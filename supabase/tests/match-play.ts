/**
 * Plays an online battle through the database's own functions (run.sh calls it after the SQL tests,
 * with MATCH_PSQL set to its psql command line): the rows the `match` edge function writes, made by
 * the same pure code (`matchCommit`, `recordOf`), stored by `match_create` / `match_commit`, read back
 * by `match_load`, and each seat's view read as a player reads it (row level security). What the
 * round trip through jsonb changes (key order, JSON nulls) must change nothing of the battle.
 * Then a battle between devices (docs/MATCHES.md § 13) goes the same way through `match_device_create`
 * / `match_device_commit` and `deviceRecordOf`: create, join, chunks, a timeout, resignations, the end.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { MapDef } from '@awm/engine';
import { nextAiAction } from '@awm/ai';
import {
  applyViewDiff,
  canonicalJson,
  createDevicesMatch,
  createMatch,
  deviceRecordOf,
  devicesCommit,
  joinDevicesMatch,
  joinMatch,
  matchCommit,
  playMatch,
  recordOf,
  resignDevices,
  rulesFor,
  stepsSince,
  submitDevicesTurn,
  timeoutDevices,
  type DeviceRecord,
  type DeviceTurn,
  type DeviceUpdate,
  type MapFingerprint,
  type MatchRecord,
  type MatchStep,
  type MatchUpdate,
  type MatchView,
} from '@awm/online';
import river from '../../apps/web/src/maps/river.json';

const psql = (process.env.MATCH_PSQL ?? '').split(' ').filter(Boolean);
if (!psql.length) throw new Error('Set MATCH_PSQL (supabase/tests/run.sh does).');
const ORDERS = 80;

/** One SQL script on the test database; the text of its last result. */
function sql(script: string): string {
  const [cmd, ...args] = psql;
  return execFileSync(cmd!, [...args, '-X', '-A', '-t', '-f', '-'], { input: script, encoding: 'utf8', maxBuffer: 64 << 20 }).trim();
}
const literal = (v: unknown) => `$json$${JSON.stringify(v)}$json$::jsonb`;
function fail(what: string): never {
  throw new Error(`FAILED (match-play): ${what}`);
}
const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);

interface Loaded {
  record: MatchRecord;
  rev: number;
  deadline: string | null;
}

function load(id: string): Loaded {
  const d = JSON.parse(sql(`select match_load('${id}', null)`)) as { match: { id: string; map_id: string | null; seq: number; rev: number; deadline_at: string | null; invite_hash: string }; seats: never[]; private: never };
  return { record: recordOf(d.match, d.match.invite_hash, d.seats, d.private), rev: d.match.rev, deadline: d.match.deadline_at };
}

/** `changeMatch` of supabase/functions/_shared/matches.ts, on this database: false when the version moved on. */
function commit(l: Loaded, u: Pick<MatchUpdate, 'record' | 'steps' | 'reply'>): boolean {
  return sql(`select match_commit('${l.record.id}', ${l.rev}, ${literal(matchCommit(l, u, Date.now()))})`) === 't';
}

/** A seat's row as its player reads it through PostgREST. */
function readView(id: string, user: string): { view: MatchView; steps: MatchStep[] } {
  const row = sql(`set role authenticated; select set_config('request.jwt.claim.sub', '${user}', false) \\g /dev/null
select json_build_object('view', view, 'steps', steps) from match_views where match_id = '${id}';`);
  if (!row || row.includes('\n')) fail(`one view for ${user}: ${row.slice(0, 80)}`);
  return JSON.parse(row) as { view: MatchView; steps: MatchStep[] };
}

const ok = <T>(c: { ok: true; value: T } | { ok: false; reason: string }, what: string): T => (c.ok ? c.value : fail(`${what}: ${c.reason}`));

const ann = randomUUID();
const bob = randomUUID();
sql(`insert into auth.users (id, email) values ('${ann}', 'ann.play@example.com'), ('${bob}', 'bob.play@example.com')`);
const map = river as MapDef;
const rules = rulesFor(map, map.rules.base).rules;

const made = ok(createMatch({ id: randomUUID(), seed: 77, inviteHash: 'c'.repeat(64) }, ann, { mapId: null, map }, { fog: true, funds: 1000, turnHours: 24 }, null, null), 'create');
const id = made.id;
sql(`select match_create('${id}', '${ann}', '${made.inviteHash}', ${literal(matchCommit(null, { record: made, steps: [], reply: null }, Date.now()))})`);
const open = load(id);
if (!same(open.record, made)) fail('an open battle reads back as made');
const join = ok(joinMatch(open.record, bob, 'aw2:max', null), 'join');
if (!commit(open, join)) fail('the join is written');
if (commit(open, join)) fail('a second write on the same version is refused');

// Each seat plays from its own view, kept up to date by its steps, as the client will.
const users = [ann, bob];
const known = new Map<number, MatchView>();
let last: { user: string; seq: number; action: ReturnType<typeof nextAiAction>; reply: MatchStep } | null = null;
for (let n = 0; n < ORDERS; n++) {
  const l = load(id);
  const state = l.record.state;
  if (!state || state.winnerTeam !== null) break;
  const user = users[state.current]!;
  const { view, steps } = readView(id, user);
  const before = known.get(state.current);
  if (before && !same(stepsSince(steps, before.seq).reduce<MatchView | null>((v, s) => v && applyViewDiff(v, s.diff), before), view)) fail(`seat ${state.current}: the kept steps lead to the head view at ${view.seq}`);
  const action = nextAiAction(view.state, rules, 'normal');
  let u = playMatch(l.record, user, { op: 'act', match: id, seq: view.seq, action });
  // The view hides what the game holds: an order that runs into it may be refused; the turn then ends.
  if (!u.ok && u.reason === 'action') u = playMatch(l.record, user, { op: 'act', match: id, seq: view.seq, action: { type: 'endTurn' } });
  const played = ok(u, `order ${n}`);
  if (!commit(l, played) || !played.reply) fail(`order ${n} is written`);
  last = { user, seq: view.seq, action, reply: played.reply };
  const head = applyViewDiff(view, played.reply.diff);
  if (!head) fail(`order ${n}: its step follows the view`);
  known.set(state.current, head);
}
if (!last) fail('orders were played');

// A retry, read back from the database, gets the same answer and writes nothing.
const again = load(id);
const retry = ok(playMatch(again.record, last.user, { op: 'act', match: id, seq: last.seq, action: last.action }), 'retry');
if (retry.record !== again.record || !same(retry.reply, last.reply)) fail('a retry after the round trip through jsonb is known');

// The other seat's view is still the head its player would rebuild, and the battle ends by resignation.
const ended = ok(playMatch(again.record, ann, { op: 'resign', match: id }), 'resign');
if (!commit(again, ended)) fail('the resignation is written');
const row = JSON.parse(sql(`select json_build_object('status', status, 'winner', winner_team, 'results', (select json_agg(result order by seat) from match_seats where match_id = id)) from matches where id = '${id}'`)) as { status: string; winner: number; results: string[] };
if (row.status !== 'ended' || row.winner !== 1 || row.results.join() !== 'lost,won') fail(`the battle ended for Bob: ${JSON.stringify(row)}`);
if (!readView(id, bob).view.ended) fail('Bob\'s view shows the end');
console.log(`match-play: ${again.record.seq} changes played through the database`);

// A battle between devices: the server follows the turn order only, so the chunks are bare `endTurn`s.
const FINGERPRINT: MapFingerprint = { game: 'aw2', mission: 'aw2:147:hard', reader: 3, hash: 'a'.repeat(64) };
const PLAN = [
  { by: 'human', team: 0 },
  { by: 'computer', team: 1 },
  { by: 'human', team: 2 },
] as const;

interface DeviceLoaded {
  record: DeviceRecord;
  rev: number;
  deadline: string | null;
}

function loadDevices(match: string): DeviceLoaded {
  const d = JSON.parse(sql(`select match_load('${match}', null)`)) as { match: { id: string; map_id: string | null; seq: number; rev: number; deadline_at: string | null; invite_hash: string }; seats: never[]; shared: never; turn: never };
  return { record: deviceRecordOf(d.match, d.match.invite_hash, d.seats, d.shared, d.turn), rev: d.match.rev, deadline: d.match.deadline_at };
}

/** `changeMatch` for a battle between devices, on this database: false when the version moved on. */
function commitDevices(l: DeviceLoaded, u: DeviceUpdate): boolean {
  return sql(`select match_device_commit('${l.record.id}', ${l.rev}, ${literal(devicesCommit(l, u, Date.now()))})`) === 't';
}

/** A query as a participant runs it through PostgREST: its JSON text. */
const readAs = (user: string, query: string) => sql(`set role authenticated; select set_config('request.jwt.claim.sub', '${user}', false) \\g /dev/null\n${query};`);

const endTurn = (seat: number): DeviceTurn => ({ seat, actions: [{ type: 'endTurn' }], out: [] });

function playDevices(): void {
  const dan = randomUUID();
  const eve = randomUUID();
  sql(`insert into auth.users (id, email) values ('${dan}', 'dan.play@example.com'), ('${eve}', 'eve.play@example.com')`);
  const id = randomUUID();
  const settings = { fog: false, funds: 1000, turnHours: 24 } as const;
  const made = ok(createDevicesMatch({ id, seed: 99, inviteHash: randomUUID().replaceAll('-', '').repeat(2) }, dan, { rom: FINGERPRINT }, [...PLAN], 0, settings, 'aw2', ['orangeStar', 'blueMoon', 'greenEarth'], null, null), 'create devices');
  sql(`select match_device_create('${id}', '${dan}', '${made.inviteHash}', ${literal(devicesCommit(null, { record: made, entry: null }, Date.now()))})`);
  let l = loadDevices(id);
  if (!same(l.record, made) || l.deadline !== null) fail('an open device battle reads back as made');
  if (joinDevicesMatch(l.record, eve, null, null, { ...FINGERPRINT, hash: 'b'.repeat(64) }).ok) fail('a join with another fingerprint is refused');

  // Each step: decide on what the database holds, write on top of that version, read it back equal.
  const step = (what: string, decide: (r: DeviceRecord) => ReturnType<typeof resignDevices>): DeviceLoaded => {
    const u = ok(decide(l.record), what);
    if (!commitDevices(l, u)) fail(`${what} is written`);
    if (commitDevices(l, u)) fail(`${what}: a second write on the same version is refused`);
    const next = loadDevices(id);
    if (!same(next.record, u.record)) fail(`${what} reads back as written`);
    l = next;
    return next;
  };
  const chunk = (user: string, turns: DeviceTurn[], ended: { winnerTeam: number | null } | null = null) => (r: DeviceRecord) =>
    submitDevicesTurn(r, user, { op: 'turn', match: id, seq: r.seq, turns, ended });

  // `l` moves on inside `step`, which the compiler does not follow: each read goes through a call.
  const current = () => l.record.progress?.current;
  step('join', (r) => joinDevicesMatch(r, eve, null, null, FINGERPRINT));
  if (current() !== 0 || !l.deadline) fail(`the battle started with a clock: ${JSON.stringify(l.record.progress)}`);
  step('the first chunk', chunk(dan, [endTurn(0), endTurn(1)]));
  if (current() !== 2) fail('Eve is next');
  const stale = submitDevicesTurn(l.record, dan, { op: 'turn', match: id, seq: 0, turns: [endTurn(0)], ended: null });
  if (stale.ok) fail('a chunk from the wrong player is refused');
  const retried = ok(submitDevicesTurn(loadDevices(id).record, eve, { op: 'turn', match: id, seq: 1, turns: [endTurn(2)], ended: null }), 'Eve\'s chunk');
  if (!commitDevices(l, retried)) fail('Eve\'s chunk is written');
  l = loadDevices(id);
  const again = ok(submitDevicesTurn(l.record, eve, { op: 'turn', match: id, seq: 1, turns: [endTurn(2)], ended: null }), 'a retry');
  if (again.record !== l.record || again.entry !== null || again.reply?.seq !== 2) fail('a retry after the round trip through jsonb gets the same answer, nothing written');

  // Dan's clock runs out: his endTurn is forced, Eve plays it before her own turn.
  step('the timeout', (r) => timeoutDevices(r));
  if (current() !== 2 || l.record.progress?.forced[0]?.join() !== 'endTurn') fail('Dan\'s forced endTurn waits for Eve\'s chunk');
  step('the chunk after the timeout', chunk(eve, [endTurn(0), endTurn(1), endTurn(2)]));
  const deadline = l.deadline;
  // Eve resigns out of turn: the army resigns in the next chunk, the clock keeps running.
  step('Eve resigns out of turn', (r) => resignDevices(r, eve));
  if (l.deadline !== deadline) fail('a resignation out of turn leaves the clock');
  step('the chunk with the resignation', chunk(dan, [endTurn(0), endTurn(1), { seat: 2, actions: [{ type: 'resign' }], out: [2] }]));
  step('Dan resigns in turn', (r) => resignDevices(r, dan));
  if (l.record.progress?.ended?.winnerTeam !== 1 || l.deadline !== null) fail('the computer won, and the clock stopped');

  const log = readAs(dan, `select string_agg(seq || kind, ',' order by seq) from match_turns where match_id = '${id}'`);
  const results = readAs(eve, `select string_agg(seat || coalesce(result, '-') || case when computer then 'c' else '' end, ',' order by seat) from match_seats where match_id = '${id}'`);
  if (!log.endsWith('1turn,2turn,3timeout,4turn,5resign,6turn,7resign') || !results.endsWith('0lost,1wonc,2lost')) fail(`the log and the seats read as played: ${log} / ${results}`);
  if (readAs(sql(`select '${randomUUID()}'`), `select count(*) from match_turns where match_id = '${id}'`).slice(-1) !== '0') fail('a stranger reads no log');
  console.log(`match-play: ${l.record.seq} changes of a battle between devices played through the database`);
}

playDevices();
