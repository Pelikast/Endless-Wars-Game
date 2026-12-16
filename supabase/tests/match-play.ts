/**
 * Plays an online battle through the database's own functions (run.sh calls it after the SQL tests,
 * with MATCH_PSQL set to its psql command line): the rows the `match` edge function writes, made by
 * the same pure code (`matchCommit`, `recordOf`), stored by `match_create` / `match_commit`, read back
 * by `match_load`, and each seat's view read as a player reads it (row level security). What the
 * round trip through jsonb changes (key order, JSON nulls) must change nothing of the battle.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { MapDef } from '@awm/engine';
import { nextAiAction } from '@awm/ai';
import {
  applyViewDiff,
  canonicalJson,
  createMatch,
  joinMatch,
  matchCommit,
  playMatch,
  recordOf,
  rulesFor,
  stepsSince,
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
