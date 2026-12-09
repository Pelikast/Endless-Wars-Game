// Finishes a leaderboard game on a mission of a player's ROM: checks the mission the device sends, replays
// the game on it with the engine (every computer move re-checked) and scores it here, never trusting the
// device's score. The mission's map is ROM data: it is checked and hashed, never stored.
import { admin, caller, CHECK_VIOLATION, fail, isUuid, json, serve } from '../_shared/http.ts';
import { checkMissionContent, MAX_ACTIONS, missionHash, sha256Hex, verifyMissionRun } from '../_shared/awm.js';

/** Edge functions get about 2 s of CPU: a longer replay stops with a checkpoint the device carries back. */
const BUDGET_MS = 1500;
/** Longest CO lists accepted (one entry per army; a map has at most 4). */
const MAX_COS = 16;
/** Longest checkpoint carried back, in characters (a game's state is far smaller). */
const MAX_CHECKPOINT = 8_000_000;

const isCoList = (v: unknown): v is (string | null)[] => Array.isArray(v) && v.length <= MAX_COS && v.every((c) => c === null || (typeof c === 'string' && c.length <= 64));

serve(async (body, req) => {
  const deadline = Date.now() + BUDGET_MS;
  const db = admin();
  const me = await caller(req, db);
  if (!me) return fail('signedOut', undefined, 401);
  if (!isUuid(body.runId)) return fail('notFound', undefined, 404);
  const runId = body.runId;
  const { data: run, error } = await db.from('mission_runs').select('*').eq('id', runId).maybeSingle();
  if (error) throw error;
  if (!run || run.user_id !== me) return fail('notFound', undefined, 404);
  if (run.status !== 'started' && run.status !== 'pending') return fail('invalid', 'submitted');

  // Every call carries the mission: the first one fixes its hash, the next ones must match it.
  const mission = checkMissionContent(body.mission, run.mission_id);
  if (!mission.ok) return fail('invalid', `mission.${mission.reason}`);
  const hash = await missionHash(mission.value);
  /** Where the replay carries on from (`MissionCheckpoint` of packages/online). */
  let from: unknown;

  if (run.status === 'started') {
    // First call: the game is attached and the run moves to "pending" in one conditional write,
    // so a parallel call cannot attach other actions.
    const actions = Array.isArray(body.actions) ? body.actions : null;
    if (!actions || actions.length > MAX_ACTIONS || !isCoList(body.cos) || (body.tagCos !== undefined && !isCoList(body.tagCos))) return fail('invalid', 'actions');
    const timeMs = Math.max(0, Math.min(2 ** 31 - 1, Math.round(Number(body.timeMs) || 0)));
    const claim = { status: 'pending', actions, cos: body.cos, tag_cos: body.tagCos ?? null, time_ms: timeMs, map_hash: hash, reader: mission.value.reader };
    const { data: claimed, error } = await db.from('mission_runs').update(claim).eq('id', runId).eq('status', 'started').select('id');
    if (error?.code === CHECK_VIOLATION) return fail('invalid', 'actions');
    if (error) throw error;
    if (!claimed?.length) return fail('invalid', 'submitted');
    Object.assign(run, claim);
  } else {
    if (run.map_hash !== hash) return fail('invalid', 'mission');
    // Carrying on: the checkpoint must be the very one this function handed out (its hash is kept).
    // Without one, the replay starts again from the first action, which is always safe.
    if (body.checkpoint !== undefined) {
      const text = typeof body.checkpoint === 'string' && body.checkpoint.length <= MAX_CHECKPOINT ? body.checkpoint : null;
      if (!text || !run.checkpoint_hash || (await sha256Hex(text)) !== run.checkpoint_hash) return fail('invalid', 'checkpoint');
      from = JSON.parse(text);
    }
  }
  // From here the run is "pending": its stored actions are replayed, whatever this request carries.

  /** Writes to the run while it is still pending (a parallel call may have finished it). */
  const finish = async (fields: Record<string, unknown>) => {
    const { error } = await db.from('mission_runs').update({ ...fields, checkpoint_hash: null, finished_at: new Date().toISOString() }).eq('id', runId).eq('status', 'pending');
    if (error) throw error;
  };
  const sub = { cos: run.cos ?? [], tagCos: run.tag_cos ?? undefined, actions: run.actions ?? [] };
  const r = verifyMissionRun(mission.value, run.seed, run.level, run.ai_revision, sub, { deadline, ...(from ? { from } : {}) });
  if (!r.ok && r.reason === 'timeout' && 'checkpoint' in r) {
    const checkpoint = JSON.stringify(r.checkpoint);
    const next = await sha256Hex(checkpoint);
    const kept = db.from('mission_runs').update({ checkpoint_hash: next }).eq('id', runId).eq('status', 'pending');
    const { data: moved, error } = await (run.checkpoint_hash ? kept.eq('checkpoint_hash', run.checkpoint_hash) : kept.is('checkpoint_hash', null)).select('id');
    if (error) throw error;
    // A parallel call carried the replay on first: this one's checkpoint is not the one kept.
    if (!moved?.length) return fail('invalid', 'submitted');
    return json({ ok: false, reason: 'pending', done: r.checkpoint.index, total: sub.actions.length, checkpoint });
  }
  if (!r.ok) {
    await finish({ status: 'rejected', reason: r.reason.slice(0, 64) });
    return json({ ok: false, reason: r.reason });
  }
  const s = r.value;
  await finish({ status: 'verified', won: s.won, score: s.total, grade: s.rank, days: s.days, units_lost: s.unitsLost });
  let position: number | null = null;
  if (s.won) {
    const { data: board } = await db.rpc('mission_leaderboard', { p_mission: run.mission_id, p_level: run.level, p_ai_revision: run.ai_revision, p_limit: 100, p_map_hash: hash });
    position = (board as { user_id: string; place: number }[] | null)?.find((e) => e.user_id === me)?.place ?? null;
  }
  return json({ ok: true, score: s, position });
});
