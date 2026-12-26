// Finishes a ranked game: replays it with the engine (and re-checks every computer move) before it reaches the leaderboard.
// A replay longer than one call (BUDGET_MS) stops with a checkpoint (status "pending"): the device calls
// again with `resume` to carry it on.
import { admin, caller, fail, isUuid, json, serve } from '../_shared/http.ts';
import { attachGame, BUDGET_MS, readGame, refusedRun, rulesRefusal, writePending } from '../_shared/runs.ts';
import { rowBugFixes, verifyRun } from '../_shared/awm.js';

serve(async (body, req) => {
  const db = admin();
  const me = await caller(req, db);
  if (!me) return fail('signedOut', undefined, 401);
  if (!isUuid(body.runId)) return fail('notFound', undefined, 404);
  const runId = body.runId;
  const newer = rulesRefusal(body.rules);
  if (newer) return newer;
  const { data: run, error } = await db.from('runs').select('*').eq('id', runId).maybeSingle();
  if (error) throw error;
  if (!run || run.user_id !== me) return fail('notFound', undefined, 404);

  if (run.status === 'started') {
    // First call: the game is attached to the run. Partners absent (or not a list, as before): none.
    const game = readGame(body, Array.isArray(body.tagCos) ? body.tagCos : null);
    if ('refused' in game) return game.refused;
    const refused = await attachGame(db, 'runs', runId, game.fields);
    if (refused) return refused;
    Object.assign(run, game.fields);
  } else if (run.status !== 'pending') {
    return fail('invalid', 'submitted');
  }
  // From here the run is "pending": its stored actions are replayed, whatever this request carries.

  const write = (fields: Record<string, unknown>) => writePending(db, 'runs', runId, fields);
  const finish = (fields: Record<string, unknown>) => write({ ...fields, finished_at: new Date().toISOString(), checkpoint: null });

  const { data: map, error: mapError } = await db.from('maps').select('data, version, daily_on').eq('id', run.map_id).maybeSingle();
  if (mapError) throw mapError;
  if (!map || map.version !== run.map_version) {
    await finish({ status: 'rejected', reason: 'version' });
    return json({ ok: false, reason: 'version' });
  }
  const sub = { cos: run.cos ?? [], tagCos: run.tag_cos ?? undefined, actions: run.actions ?? [] };
  const deadline = Date.now() + BUDGET_MS;
  // ai_revision: the computer player the run was started against (0 for runs started before the column existed); bug_fixes (or fixed_bugs for a run without a list): the fixes it was started with (only the row's own values count, never the request's).
  // daily_on: a challenge of the day, whose COs the map fixes.
  const options = { deadline, fixBugs: rowBugFixes(run), challenge: map.daily_on !== null, ...(run.checkpoint ? { from: run.checkpoint } : {}) };
  const r = verifyRun(run.map_id, map.data, run.seed, run.level, run.ai_revision ?? 0, sub, options);
  if (!r.ok && r.reason === 'timeout' && 'checkpoint' in r) {
    await write({ checkpoint: r.checkpoint });
    return json({ ok: false, reason: 'pending', done: r.checkpoint.index, total: sub.actions.length });
  }
  if (!r.ok) {
    const out = refusedRun(run, r.reason, (c) => ({ days: c.days, units_lost: c.unitsLost }));
    await finish(out.fields);
    return json({ ok: false, reason: out.reason });
  }
  const s = r.value;
  await finish({ status: 'verified', won: s.won, days: s.days, units_lost: s.unitsLost, units_built: s.unitsBuilt, damage_dealt: s.damageDealt });
  let rank: number | null = null;
  if (s.won) {
    const { data: board } = await db.rpc('leaderboard', { p_map: run.map_id, p_level: run.level, p_limit: 200, p_fixed_bugs: run.fixed_bugs === true });
    rank = (board as { user_id: string; rank: number }[] | null)?.find((e) => e.user_id === me)?.rank ?? null;
  }
  return json({ ok: true, score: s, rank });
});
