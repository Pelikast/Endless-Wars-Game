/**
 * Checks the two edge functions that finish ranked games (`submit-run`, `submit-mission-run`) and the
 * database functions of the `kept_scores` migration on the Supabase project: a throw-away account sends
 * games through `SupabaseService` (the client's code), then is deleted through `delete-account`.
 *
 * No line may appear in a leaderboard, not even for a second: every game sent is the account's defeat or
 * one the server refuses, proven on this machine first (runs-games.ts), and no `claim` is ever sent. A claim
 * is what lets the server keep a game it cannot replay as an unverified WIN (`refusedRun`), if it runs
 * newer rules.
 *
 * Nothing of another player changes either. On the community map every game sent ends refused, as a
 * verified one, even lost, would count a play there (the `count_play` trigger). Verified defeats are sent
 * on missions only, which touch no other row.
 *
 * Usage: SUPABASE_SERVICE_ROLE_KEY=… NODE_USE_ENV_PROXY=1 npx vite-node scripts/runs-e2e.ts
 *        npx vite-node scripts/runs-e2e.ts -- --dry   (no network, no key: the games, built and judged here)
 * The missions come from the ROMs in roms/; without any, their checks are skipped.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { MapDef } from '@awm/engine';
import { AI_REVISION, type AiLevel } from '@awm/ai';
import { canonicalJson, missionHash, RULES_REVISION, SupabaseService, type MissionContent, type MissionRunResult, type RunResult } from '@awm/online';
import { check, exitWithVerdict, liveProject, ms, reasonOf, refusal } from './live-project.js';
import {
  assertLost,
  assertNeverVerifiable,
  IMPOSSIBLE_REASON,
  isPlainDuel,
  lostGame,
  mapSubject,
  missionSubject,
  pickLong,
  proveRefusedAtEnd,
  replayInCalls,
  romMissions,
  spoiled,
  tampered,
  type Game,
  type Subject,
} from './runs-games.js';

/** Community maps read while looking for one that gives a long enough game. */
const MAPS_TRIED = 10;
/** Ranked missions tried for the same. */
const MISSIONS_TRIED = 6;
const DRY_MAPS = ['river', 'island', 'houseRules'];
/** A record no column takes, several times over: a valid one would be a won line on a leaderboard. */
const INVALID_RECORD = { mission_id: 'not-a-mission', score: 'none', grade: 'Z', days: -1, units_lost: -1, time_ms: -1, at: 'never' };

type Project = ReturnType<typeof liveProject>;

/** The signed-in throw-away account and the calls its client made. */
interface Session {
  project: Project;
  online: SupabaseService;
  id: string;
  paths: string[];
  http: typeof fetch;
}

/** One leaderboard as a device reaches it: a subject, its table and its function. */
interface Board {
  fn: 'submit-run' | 'submit-mission-run';
  table: 'runs' | 'mission_runs';
  subject: Subject;
  /** A versus map: its games have neither score nor rank. */
  unscored?: boolean;
  start(level: AiLevel): Promise<{ runId: string; seed: number; aiRevision: number }>;
  startDevice(key: string, game: Game): Promise<{ runId: string; seed: number }>;
  submit(runId: string, game: Game, rules?: number): Promise<RunResult | MissionRunResult>;
}

/** What the client sends of a finished game, its `claim` left out on purpose (top of the file). */
const sent = (runId: string, game: Game, rules: number) => ({ runId, cos: game.setup.cos, ...(game.setup.tagCos ? { tagCos: game.setup.tagCos } : {}), actions: game.actions, timeMs: 1000, rules });
const registered = (key: string, game: Game) => ({ key, level: game.level, seed: game.seed, aiRevision: AI_REVISION, playedAt: new Date().toISOString() });

function mapBoard({ online }: Session, map: { id: string; version: number }, subject: Subject): Board {
  return {
    fn: 'submit-run',
    table: 'runs',
    subject,
    start: (level) => online.startRun(map.id, level),
    startDevice: (key, game) => online.startDeviceRun({ ...registered(key, game), mapId: map.id, version: map.version }),
    // Every submission to `submit-run` goes through here, behind the gate.
    submit: (runId, game, rules = RULES_REVISION) => {
      assertNeverVerifiable(subject, game);
      return online.submitRun(sent(runId, game, rules));
    },
  };
}

function missionBoard({ online }: Session, mission: MissionContent, subject: Subject): Board {
  return {
    fn: 'submit-mission-run',
    table: 'mission_runs',
    subject,
    unscored: mission.group === 'versus',
    start: (level) => online.startMissionRun(mission.id, level),
    startDevice: (key, game) => online.startDeviceMissionRun({ ...registered(key, game), missionId: mission.id }),
    submit: (runId, game, rules = RULES_REVISION) => online.submitMissionRun({ ...sent(runId, game, rules), mission }),
  };
}

const runRow = async ({ online }: Session, board: Board, runId: string) =>
  (await online.request<{ status: string; won: boolean | null; actions: unknown }[]>('GET', `/rest/v1/${board.table}?id=eq.${encodeURIComponent(runId)}&select=status,won,actions`))[0];

/** Sends a verified defeat (missions only) and compares the server's verdict with this machine's. */
async function sendDefeat(board: Board, runId: string, game: Game) {
  const local = assertLost(board.subject, game);
  const r = await board.submit(runId, game);
  // Never expected; thrown so that the account, and the line with it, goes at once.
  if (r.ok && r.score.won) throw new Error(`${board.fn}: the server finds a victory, stopping`);
  check(r.ok && canonicalJson(r.score) === canonicalJson(JSON.parse(JSON.stringify(local))), `${board.fn}: verified as a defeat, with this machine's figures${r.ok ? '' : ` (${r.reason})`}`);
  check(r.ok && 'position' in r && r.position === null, `${board.fn}: a defeat has no place on the board`);
  return r;
}

/** Both functions refuse a request with no player behind it. */
async function signedOutChecks(s: Session, board: Board, runId: string) {
  const { url, anonKey } = s.project;
  const post = (headers: Record<string, string>) =>
    s.http(`${url}/functions/v1/${board.fn}`, { method: 'POST', headers: { apikey: anonKey, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ runId }) });
  const bare = await post({});
  check(bare.status === 401, `${board.fn}: no token at all is refused (${bare.status})`);
  const visitor = await post({ Authorization: `Bearer ${anonKey}` });
  const body = (await visitor.json().catch(() => null)) as { error?: string } | null;
  check(visitor.status === 401 && body?.error === 'signedOut', `${board.fn}: the public key is not a sign-in (${visitor.status} ${body?.error ?? ''})`);
}

/** The refusals that write nothing: newer rules than the server's, and no player. */
async function untouchedChecks(s: Session, board: Board, runId: string, game: Game) {
  check((await refusal(board.submit(runId, game, RULES_REVISION + 1))) === 'invalid:serverOlder', `${board.fn}: newer rules than the server's are told serverOlder`);
  const left = await runRow(s, board, runId);
  check(left?.status === 'started' && left.actions === null, `${board.fn}: and the run is left as it was`);
  await signedOutChecks(s, board, runId);
}

async function tamperedChecks(s: Session, board: Board, runId: string, game: Game) {
  const r = await board.submit(runId, tampered(board.subject, game));
  check(!r.ok && r.reason === 'aiMismatch', `${board.fn}: a changed computer action is refused (${r.ok ? 'accepted' : r.reason})`);
  const row = await runRow(s, board, runId);
  check(row?.status === 'rejected' && row.won === null, `${board.fn}: and kept as rejected`);
}

const sentTwiceCheck = async (board: Board, runId: string, game: Game) =>
  check((await refusal(board.submit(runId, game))) === 'invalid:submitted', `${board.fn}: the same run sent twice is refused`);

/** A run with the server's seed. */
async function startedGame(board: Board) {
  const ticket = await board.start('normal');
  check(ticket.aiRevision === AI_REVISION, `${board.fn}: a run started for ${board.subject.name}`);
  return { runId: ticket.runId, game: lostGame(board.subject, ticket.seed, 'normal') };
}

/** The community map, server seed: refusals only. */
async function mapShortChecks(s: Session, board: Board) {
  const { runId, game: lost } = await startedGame(board);
  const game = spoiled(lost);
  await untouchedChecks(s, board, runId, game);
  await tamperedChecks(s, board, runId, game);
  await sentTwiceCheck(board, runId, game);
}

/** A mission, server seed: a defeat verified, and the refusals around it. */
async function missionShortChecks(s: Session, board: Board) {
  const { runId, game } = await startedGame(board);
  assertLost(board.subject, game);
  await untouchedChecks(s, board, runId, game);
  const r = await sendDefeat(board, runId, game);
  if (board.unscored) check(r.ok && !('total' in r.score) && !('rank' in r.score), `${board.fn}: a versus map has neither score nor rank`);
  await sentTwiceCheck(board, runId, game);

  const second = await startedGame(board);
  assertLost(board.subject, second.game);
  await tamperedChecks(s, board, second.runId, second.game);
}

/** A game registered by the device, long enough that its replay is stopped and resumed; `send` checks the verdict. */
async function longChecks(s: Session, board: Board, game: Game, send: (runId: string) => Promise<void>) {
  const key = randomUUID();
  const run = await board.startDevice(key, game);
  const again = await board.startDevice(key, game);
  check(run.runId === again.runId && run.seed === game.seed, `${board.table}: a device run keeps its seed, and the same key gives the same run`);
  const count = () => s.paths.filter((p) => p === `/functions/v1/${board.fn}`).length;
  const before = count();
  const t0 = performance.now();
  await send(run.runId);
  const calls = count() - before;
  check(calls >= 2, `${board.fn}: the replay outlasted one call (${calls} calls, ${ms(t0)} ms in all): pending, then resumed`);
}

/**
 * The community map's long game, refused only at its last action. A resumed replay that read the stored
 * actions wrongly (the old `jsonb` key order bug) would say `aiMismatch` instead.
 */
async function mapLongChecks(s: Session, board: Board, long: Game) {
  const game = spoiled(long);
  console.log(`     refused at its last action here too, in ${proveRefusedAtEnd(board.subject, game)} call(s)`);
  await longChecks(s, board, game, async (runId) => {
    const r = await board.submit(runId, game);
    check(!r.ok && r.reason === IMPOSSIBLE_REASON, `${board.fn}: every computer action accepted, refused at the person's last one (${r.ok ? 'accepted' : r.reason})`);
    const row = await runRow(s, board, runId);
    check(row?.status === 'rejected' && row.won === null, `${board.fn}: and kept as rejected`);
  });
}

async function oldRecordChecks({ online }: Session) {
  const send = (records: object[]) => online.request<number>('POST', '/rest/v1/rpc/submit_old_records', { p_records: records });
  check((await send([])) === 0, 'submit_old_records: an empty list writes nothing');
  check((await send([INVALID_RECORD])) === 0, 'submit_old_records: an invalid entry writes nothing');
}

/** Lines as PostgREST answers them to a client from before `p_unverified`. */
type BoardLine = { user_id: string; verified?: boolean };

function checkLines(what: string, players: string[], old: BoardLine[], me: string) {
  check(!players.includes(me) && !old.some((l) => l.user_id === me), `${what}: the throwaway player is not on it (${players.length} lines, ${old.length} without p_unverified)`);
  check(old.every((l) => l.verified !== false), `${what}: without p_unverified, verified lines only`);
}

async function mapBoardChecks({ online, id }: Session, mapId: string, levels: AiLevel[]) {
  for (const level of new Set(levels)) {
    const lines = await online.leaderboard(mapId, level, 200);
    const old = await online.request<BoardLine[]>('POST', '/rest/v1/rpc/leaderboard', { p_map: mapId, p_level: level, p_limit: 200 });
    checkLines(`leaderboard (${level})`, lines.map((l) => l.player.id), old, id);
  }
}

async function missionBoardChecks({ online, id }: Session, mission: MissionContent, levels: AiLevel[]) {
  const mapHash = await missionHash(mission);
  for (const level of new Set(levels)) {
    // A signed-in player's own line comes back whatever its place: none means none exists.
    const lines = [...(await online.missionLeaderboard(mission.id, level, { limit: 100, mapHash })), ...(await online.missionLeaderboard(mission.id, level, { limit: 100 }))];
    const args = { p_mission: mission.id, p_level: level, p_ai_revision: AI_REVISION, p_limit: 100, p_map_hash: mapHash };
    const old = await online.request<BoardLine[]>('POST', '/rest/v1/rpc/mission_leaderboard', args);
    checkLines(`mission_leaderboard ${mission.id} (${level})`, lines.map((l) => l.player.id), old, id);
  }
}

/** The account's own rows, read as it may read them: nothing that any board would show. */
async function ownRowChecks({ online, id }: Session) {
  for (const table of ['runs', 'mission_runs']) {
    const rows = await online.request<{ status: string; won: boolean | null }[]>('GET', `/rest/v1/${table}?user_id=eq.${encodeURIComponent(id)}&select=status,won`);
    check(rows.every((r) => r.won !== true && r.status !== 'unverified'), `${table}: ${rows.length} rows of the throwaway player, none won nor unverified`);
    if (table === 'runs') check(rows.every((r) => r.status !== 'verified'), 'runs: none verified, so no play was counted');
  }
}

async function playsCheck({ online }: Session, map: { id: string; plays: number }) {
  const now = (await online.get(map.id))?.plays;
  check(now === map.plays, `community map ${map.id}: plays as before (${map.plays}, now ${now}; another player finishing on it meanwhile would raise it)`);
}

/** One part of the run: a failure is reported and the others still run. */
async function section(name: string, run: () => Promise<void>) {
  console.log(`\n-- ${name}`);
  try {
    await run();
  } catch (e) {
    check(false, `${name}: ${e instanceof Error && !('code' in e) ? e.message : reasonOf(e)}`);
  }
}

async function removeAccount({ project, online, id }: Session) {
  console.log('\n-- deleting the account');
  try {
    await online.deleteAccount();
    for (const table of ['runs', 'mission_runs']) {
      const rows = (await project.asAdmin('GET', `/rest/v1/${table}?user_id=eq.${encodeURIComponent(id)}&select=id`)) as unknown[];
      check(rows.length === 0, `${table}: no row of the deleted account remains`);
    }
  } catch (e) {
    check(false, `THE THROWAWAY ACCOUNT MAY REMAIN, delete user ${id} by hand (${reasonOf(e)})`);
  }
}

/** A community map from the public listing (reads only) with its long game: the smallest that gives one. */
async function chooseMap(visitor: SupabaseService) {
  const listed = await visitor.search({ limit: 50 });
  const small = listed.filter((m) => m.players === 2).sort((a, b) => a.width * a.height - b.width * b.height).slice(0, MAPS_TRIED);
  const subjects = [];
  for (const summary of small) {
    const published = await visitor.get(summary.id);
    if (published && isPlainDuel(published.map)) subjects.push({ ...mapSubject(published.id, published.map), id: published.id, version: published.version, plays: published.plays });
  }
  return pickLong(subjects);
}

/** The ranked mission with its long game, and the versus map. */
function chooseMissions() {
  const missions = romMissions();
  if (!missions) return null;
  const ranked = pickLong(missions.ranked.slice(0, MISSIONS_TRIED).map((c) => ({ ...missionSubject(c), content: c })));
  return ranked ? { ranked, versus: missions.versus[0]! } : null;
}

/** Fetch with each call's path and time printed (never its query, headers or body). */
function timedHttp(paths: string[]): typeof fetch {
  return async (input, init) => {
    const { pathname } = new URL(String(input));
    const t0 = performance.now();
    const res = await fetch(input, init);
    paths.push(pathname);
    console.log(`     ${init?.method ?? 'GET'} ${pathname} ${res.status} ${ms(t0)} ms`);
    return res;
  };
}

async function live() {
  const project = liveProject();
  const paths: string[] = [];
  const http = timedHttp(paths);
  // The long games are built before the account exists: it lives only while the server is asked.
  const picked = await chooseMap(new SupabaseService({ url: project.url, anonKey: project.anonKey }, undefined, http));
  if (!picked) throw new Error('no published two-army map gives a game to send');
  const missions = chooseMissions();
  if (!missions) console.log('SKIP missions: no ROM in roms/ gives them');
  const { online, id } = await project.player('runs-e2e', 'runs', http);
  const s: Session = { project, online, id, paths, http };
  console.log(`throwaway account ${id}`);
  try {
    const { subject, game } = picked;
    const map = mapBoard(s, subject, subject);
    await section('submit-run, server seed', () => mapShortChecks(s, map));
    await section('submit-run, device run', () => mapLongChecks(s, map, game));
    if (missions) {
      const { ranked, versus } = missions;
      const board = missionBoard(s, ranked.subject.content, ranked.subject);
      await section('submit-mission-run, server seed', () => missionShortChecks(s, board));
      await section('submit-mission-run, device run', () => longChecks(s, board, ranked.game, async (runId) => void (await sendDefeat(board, runId, ranked.game))));
      await section('submit-mission-run, versus map', () => missionShortChecks(s, missionBoard(s, versus, missionSubject(versus))));
    }
    await section('old records', () => oldRecordChecks(s));
    await section('leaderboards', async () => {
      await mapBoardChecks(s, subject.id, ['normal', game.level]);
      if (!missions) return;
      await missionBoardChecks(s, missions.ranked.subject.content, ['normal', missions.ranked.game.level]);
      await missionBoardChecks(s, missions.versus, ['normal']);
    });
    await section('own rows', () => ownRowChecks(s));
    await section('community map untouched', () => playsCheck(s, subject));
  } finally {
    await removeAccount(s);
  }
}

/** Short games as they would be sent: defeats, their tampered copies refused. */
function dryShort(subject: Subject, community: boolean) {
  const lost = lostGame(subject, 7, 'normal');
  assertLost(subject, lost);
  const game = community ? spoiled(lost) : lost;
  tampered(subject, game);
  if (!community) return check(true, `${subject.name}: short defeat (${game.actions.length} actions), its tampered copy refused`);
  proveRefusedAtEnd(subject, game);
  const gate = (() => {
    try {
      assertNeverVerifiable(subject, lost);
      return 'open';
    } catch {
      return 'shut';
    }
  })();
  check(gate === 'shut', `${subject.name}: the gate stops the verifiable defeat; its spoiled copy is refused at the end, as is its tampered one`);
}

/** The long games, the server's calls imitated: the community map's refused at the end, the mission's verified. */
function dryLong(long: ReturnType<typeof pickLong>, community: boolean) {
  if (!long) return check(false, 'no long game found');
  const t0 = performance.now();
  if (community) {
    const calls = proveRefusedAtEnd(long.subject, spoiled(long.game));
    return check(calls >= 2, `long spoiled game: ${IMPOSSIBLE_REASON} at its last action, in one call and in ${calls} (${ms(t0)} ms)`);
  }
  const local = assertLost(long.subject, long.game);
  const { calls, result } = replayInCalls(long.subject, long.game);
  check(calls >= 2 && result.ok && canonicalJson(result.value) === canonicalJson(local), `long defeat replayed in ${calls} calls (${ms(t0)} ms) with the figures of one call`);
}

function dry() {
  const maps = DRY_MAPS.map((name) => JSON.parse(readFileSync(new URL(`../apps/web/src/maps/${name}.json`, import.meta.url), 'utf8')) as MapDef);
  const subjects = maps.filter(isPlainDuel).map((map) => mapSubject('dry', map));
  console.log('-- maps (as community maps)');
  for (const subject of subjects) dryShort(subject, true);
  dryLong(pickLong(subjects), true);
  console.log('-- missions');
  const missions = chooseMissions();
  if (!missions) return console.log('SKIP missions: no ROM in roms/ gives them');
  for (const subject of [missions.ranked.subject, missionSubject(missions.versus)]) dryShort(subject, false);
  dryLong(missions.ranked, false);
}

if (process.argv.includes('--dry')) dry();
else await live();
exitWithVerdict();
