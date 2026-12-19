// Finishes a ranked game: replays it with the engine (and re-checks every computer move) before it reaches the leaderboard.
import { admin, caller, CHECK_VIOLATION, fail, isUuid, json, serve } from '../_shared/http.ts';
import { isCoList, MAX_ACTIONS, verifyRun } from '../_shared/awm.js';

/**
 * Edge functions get about 2 s of CPU: a longer replay stops with a checkpoint
 * (status "pending") and the device calls again with `resume` to carry it on.
 */
const BUDGET_MS = 1500;

serve(async (body, req) => {
  const deadline = Date.now() + BUDGET_MS;
  const db = admin();
  const me = await caller(req, db);
  if (!me) return fail('signedOut', undefined, 401);
  if (!isUuid(body.runId)) return fail('notFound', undefined, 404);
  const runId = body.runId;
  const { data: run, error } = await db.from('runs').select('*').eq('id', runId).maybeSingle();
  if (error) throw error;
  if (!run || run.user_id !== me) return fail('notFound', undefined, 404);

  if (run.status === 'started') {
    // First call: the game is attached and the run moves to "pending" in one
    // conditional write, so a parallel call cannot attach other actions, and a
    // call the platform stops still leaves a game `verify:pending` can finish.
    const actions = Array.isArray(body.actions) ? body.actions : null;
    const cos = body.cos;
    // Absent (or not a list, as before): no tag partners.
    const tagCos = Array.isArray(body.tagCos) ? body.tagCos : null;
    if (!actions || actions.length > MAX_ACTIONS || !isCoList(cos) || (tagCos && !isCoList(tagCos))) return fail('invalid', 'actions');
    const timeMs = Math.max(0, Math.min(2 ** 31 - 1, Math.round(Number(body.timeMs) || 0)));
    const claim = { status: 'pending', actions, cos, tag_cos: tagCos, time_ms: timeMs };
    const { data: claimed, error } = await db.from('runs').update(claim).eq('id', runId).eq('status', 'started').select('id');
    if (error?.code === CHECK_VIOLATION) return fail('invalid', 'actions');
    if (error) throw error;
    if (!claimed?.length) return fail('invalid', 'submitted');
    Object.assign(run, claim);
  } else if (run.status !== 'pending') {
    return fail('invalid', 'submitted');
  }
  // From here the run is "pending": its stored actions are replayed, whatever this request carries.

  /** Writes to the run while it is still pending (a parallel call may have finished it). */
  const write = async (fields: Record<string, unknown>) => {
    const { error } = await db.from('runs').update(fields).eq('id', runId).eq('status', 'pending');
    if (error) throw error;
  };
  const finish = (fields: Record<string, unknown>) => write({ ...fields, finished_at: new Date().toISOString(), checkpoint: null });

  const { data: map, error: mapError } = await db.from('maps').select('data, version').eq('id', run.map_id).maybeSingle();
  if (mapError) throw mapError;
  if (!map || map.version !== run.map_version) {
    await finish({ status: 'rejected', reason: 'version' });
    return json({ ok: false, reason: 'version' });
  }
  const sub = { cos: run.cos ?? [], tagCos: run.tag_cos ?? undefined, actions: run.actions ?? [] };
  // ai_revision: the computer player the run was started against (0 for runs started before the column existed); fixed_bugs: the variant it was started in (only the row's own value counts, never the request's).
  const r = verifyRun(run.map_id, map.data, run.seed, run.level, run.ai_revision ?? 0, sub, { deadline, fixBugs: run.fixed_bugs === true, ...(run.checkpoint ? { from: run.checkpoint } : {}) });
  if (!r.ok && r.reason === 'timeout' && 'checkpoint' in r) {
    await write({ checkpoint: r.checkpoint });
    return json({ ok: false, reason: 'pending', done: r.checkpoint.index, total: sub.actions.length });
  }
  if (!r.ok) {
    await finish({ status: 'rejected', reason: r.reason });
    return json({ ok: false, reason: r.reason });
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
