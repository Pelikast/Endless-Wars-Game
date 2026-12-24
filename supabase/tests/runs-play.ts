/**
 * Replays a ranked community game as the server does when one call is not enough (run.sh calls it after
 * the SQL tests, with MATCH_PSQL set to its psql command line): the game's actions and the replay's
 * checkpoint are stored in `runs`, read back, and the replay carries on from them as `submit-run` does.
 * PostgreSQL's jsonb reorders object keys, which must change nothing of the verdict: resumed replays
 * used to be refused at their first computer action (`aiMismatch`).
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { applyAction, playerAt, type Action, type MapDef } from '@awm/engine';
import { AI_REVISION, nextAiAction } from '@awm/ai';
import { canonicalJson, fogTrap, rankedSetup, startGame, verifyRun, type RunCheck, type RunCheckpoint } from '@awm/online';
import river from '../../apps/web/src/maps/river.json';

const psql = (process.env.MATCH_PSQL ?? '').split(' ').filter(Boolean);
if (!psql.length) throw new Error('Set MATCH_PSQL (supabase/tests/run.sh does).');
/** A seed whose game ends well within the day limit; registered as a device game, which lets the test choose it. */
const SEED = 3;
const LEVEL = 'normal';

/** One SQL script on the test database; the text of its last result. */
function sql(script: string): string {
  const [cmd, ...args] = psql;
  return execFileSync(cmd!, [...args, '-X', '-A', '-t', '-f', '-'], { input: script, encoding: 'utf8', maxBuffer: 64 << 20 }).trim();
}
const literal = (v: unknown) => `$json$${JSON.stringify(v)}$json$::jsonb`;
function fail(what: string): never {
  throw new Error(`FAILED (runs-play): ${what}`);
}

/** The whole game, both sides played by the AI (the person's moves only have to be legal). */
function playOut(mapId: string, map: MapDef): Action[] {
  const { rules, state } = startGame(rankedSetup(mapId, map, SEED, LEVEL, AI_REVISION, [null]));
  const actions: Action[] = [];
  while (state.winnerTeam === null) {
    if (actions.length >= 5000 || state.day > 99) fail('the game ends');
    let action = nextAiAction(state, rules, LEVEL);
    if (playerAt(state, state.current).ai) action = fogTrap(state, rules, action).action;
    applyAction(state, rules, action);
    actions.push(action);
  }
  return actions;
}

const fay = randomUUID();
const mapId = randomUUID();
sql(`insert into auth.users (id, email) values ('${fay}', 'runs.play@example.com');
insert into maps (id, owner, name, base, width, height, players, data)
  values ('${mapId}', '${fay}', 'River', 'aw2', ${river.width}, ${river.height}, ${river.players.length}, ${literal(river)});`);
const runId = sql(`set role authenticated; select set_config('request.jwt.claim.sub', '${fay}', false) \\g /dev/null
select run_id from start_device_run('${randomUUID()}', '${mapId}', 1, '${LEVEL}', ${AI_REVISION}::smallint, ${SEED});`);

// The first call of submit-run: the map read from the database, the actions as the device sent them.
const map = JSON.parse(sql(`select data from maps where id = '${mapId}'`)) as MapDef;
const actions = playOut(mapId, map);
const sub = { cos: [null], actions };
const whole = verifyRun(mapId, map, SEED, LEVEL, AI_REVISION, sub);
if (!whole.ok) fail(`the game replays in one call: ${whole.reason} ${'detail' in whole ? whole.detail : ''}`);
// A clock that counts how often it is looked at (before each action): this deadline stops the call near the middle.
let looks = 0;
const first = verifyRun(mapId, map, SEED, LEVEL, AI_REVISION, sub, { deadline: Math.floor(actions.length / 2), now: () => ++looks });
if (first.ok || !('checkpoint' in first)) fail(`the first call stops on its deadline: ${actions.length} actions`);
const { index } = first.checkpoint;
sql(`set role service_role;
update runs set status = 'pending', actions = ${literal(actions)}, cos = ${literal(sub.cos)}, time_ms = 1000, checkpoint = ${literal(first.checkpoint)} where id = '${runId}';`);

// The next call: everything comes from the row.
interface Row {
  map_id: string;
  seed: number;
  level: typeof LEVEL;
  ai_revision: number;
  cos: (string | null)[];
  actions: Action[];
  checkpoint: RunCheckpoint;
}
const run = JSON.parse(sql(`select row_to_json(r) from runs r where id = '${runId}'`)) as Row;
if (canonicalJson(run.actions) !== canonicalJson(actions)) fail('the actions read back are the game\'s');
if (JSON.stringify(run.actions) === JSON.stringify(actions)) fail('jsonb reorders keys: without that, this test proves nothing');
const resumed: RunCheck = verifyRun(run.map_id, map, run.seed, run.level, run.ai_revision, { cos: run.cos, actions: run.actions }, { from: run.checkpoint });
if (!resumed.ok) fail(`the replay carries on from what the database holds: ${resumed.reason} ${'detail' in resumed ? resumed.detail : ''}`);
if (canonicalJson(resumed.value) !== canonicalJson(whole.value)) fail('with the same score as in one call');
console.log(`runs-play: ${actions.length} actions replayed, resumed at ${index} from the database`);
