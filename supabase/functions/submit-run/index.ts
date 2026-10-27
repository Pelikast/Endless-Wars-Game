// Finishes a ranked game: replays it with the engine (and re-checks every computer move) before it reaches the leaderboard.
import { admin, caller, fail, json, serve } from '../_shared/http.ts';
import { MAX_ACTIONS, verifyRun } from '../_shared/awm.js';

/** Edge functions get about 2 s of CPU: longer replays are kept as "pending" for `npm run verify:pending`. */
const BUDGET_MS = 1500;

serve(async (body, req) => {
  const db = admin();
  const me = await caller(req, db);
  if (!me) return fail('signedOut', undefined, 401);
  const runId = typeof body.runId === 'string' ? body.runId : '';
  const { data: run } = await db.from('runs').select('*').eq('id', runId).maybeSingle();
  if (!run || run.user_id !== me) return fail('notFound', undefined, 404);
  if (run.status !== 'started') return fail('invalid', 'submitted');
  const actions = Array.isArray(body.actions) ? body.actions : null;
  const cos = Array.isArray(body.cos) ? body.cos : null;
  const tagCos = Array.isArray(body.tagCos) ? body.tagCos : undefined;
  const timeMs = Math.max(0, Math.min(2 ** 31 - 1, Math.round(Number(body.timeMs) || 0)));
  if (!actions || actions.length > MAX_ACTIONS || !cos) return fail('invalid', 'actions');

  const { data: map } = await db.from('maps').select('data, version').eq('id', run.map_id).maybeSingle();
  const finish = (fields: Record<string, unknown>) =>
    db.from('runs').update({ cos, tag_cos: tagCos ?? null, time_ms: timeMs, finished_at: new Date().toISOString(), ...fields }).eq('id', runId);
  if (!map || map.version !== run.map_version) {
    await finish({ status: 'rejected', reason: 'version' });
    return json({ ok: false, reason: 'version' });
  }
  const r = verifyRun(run.map_id, map.data, run.seed, run.level, { cos, tagCos, actions }, { deadline: Date.now() + BUDGET_MS });
  if (!r.ok && r.reason === 'timeout') {
    await finish({ status: 'pending', actions });
    return json({ ok: false, reason: 'pending' });
  }
  if (!r.ok) {
    await finish({ status: 'rejected', reason: r.reason, actions });
    return json({ ok: false, reason: r.reason });
  }
  const s = r.value;
  await finish({ status: 'verified', actions, won: s.won, days: s.days, units_lost: s.unitsLost, units_built: s.unitsBuilt, damage_dealt: s.damageDealt });
  let rank: number | null = null;
  if (s.won) {
    const { data: board } = await db.rpc('leaderboard', { p_map: run.map_id, p_level: run.level, p_limit: 200 });
    rank = (board as { user_id: string; rank: number }[] | null)?.find((e) => e.user_id === me)?.rank ?? null;
  }
  return json({ ok: true, score: s, rank });
});
