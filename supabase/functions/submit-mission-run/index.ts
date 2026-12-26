// Finishes a leaderboard game on a mission of a player's ROM: checks the mission the device sends, replays
// the game on it with the engine (every computer move re-checked) and scores it here, never trusting the
// device's score. The mission's map is ROM data: it is checked and hashed, never stored.
// A replay longer than one call (BUDGET_MS) stops with a checkpoint the device carries back.
import { admin, caller, fail, isUuid, json, serve } from '../_shared/http.ts';
import { attachGame, BUDGET_MS, readGame, refusedRun, rulesRefusal, writePending } from '../_shared/runs.ts';
import { checkMissionContent, missionHash, rowBugFixes, sha256Hex, verifyMissionRun } from '../_shared/awm.js';

/** Longest checkpoint carried back, in characters (a game's state is far smaller). */
const MAX_CHECKPOINT = 8_000_000;

serve(async (body, req) => {
  const db = admin();
  const me = await caller(req, db);
  if (!me) return fail('signedOut', undefined, 401);
  if (!isUuid(body.runId)) return fail('notFound', undefined, 404);
  const runId = body.runId;
  // Before the mission is checked: a newer client's mission may be one this server cannot read yet.
  const newer = rulesRefusal(body.rules);
  if (newer) return newer;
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
    // First call: the game is attached to the run, with the mission's fingerprint.
    const game = readGame(body, body.tagCos ?? null);
    if ('refused' in game) return game.refused;
    const fields = { ...game.fields, map_hash: hash, reader: mission.value.reader };
    const refused = await attachGame(db, 'mission_runs', runId, fields);
    if (refused) return refused;
    Object.assign(run, fields);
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

  const finish = (fields: Record<string, unknown>) => writePending(db, 'mission_runs', runId, { ...fields, checkpoint_hash: null, finished_at: new Date().toISOString() });
  const sub = { cos: run.cos ?? [], tagCos: run.tag_cos ?? undefined, actions: run.actions ?? [] };
  const deadline = Date.now() + BUDGET_MS;
  const r = verifyMissionRun(mission.value, run.seed, run.level, run.ai_revision, sub, { deadline, fixBugs: rowBugFixes(run), ...(from ? { from } : {}) });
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
    // Versus maps have neither score nor rank.
    const out = refusedRun(run, r.reason, (c) => ({ days: c.days, units_lost: c.unitsLost, score: c.score ?? null, grade: c.rank ?? null }));
    await finish(out.fields);
    return json({ ok: false, reason: out.reason });
  }
  const s = r.value;
  await finish({ status: 'verified', won: s.won, score: s.total ?? null, grade: s.rank ?? null, days: s.days, units_lost: s.unitsLost });
  let position: number | null = null;
  if (s.won) {
    const { data: board } = await db.rpc('mission_leaderboard', { p_mission: run.mission_id, p_level: run.level, p_ai_revision: run.ai_revision, p_limit: 100, p_map_hash: hash, p_fixed_bugs: run.fixed_bugs === true });
    position = (board as { user_id: string; place: number }[] | null)?.find((e) => e.user_id === me)?.place ?? null;
  }
  return json({ ok: true, score: s, position });
});
