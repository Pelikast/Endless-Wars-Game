/**
 * Finishes the ranked games left "pending" (the device stops carrying the
 * replay on after a while, or was closed before the end). Run it anywhere Node runs, e.g. on a
 * schedule: SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… npm run verify:pending
 * (the service role key stays in that machine's environment, never in the repo).
 */
import type { BugFixId, MapDef } from '@awm/engine';
import type { AiLevel } from '@awm/ai';
import { checkClaim, refusal } from '../src/claims.js';
import { rowBugFixes, verifyRun } from '../src/validate.js';
import type { RunSubmission } from '../src/types.js';

interface PendingRun {
  id: string;
  map_id: string;
  map_version: number;
  level: AiLevel;
  seed: number;
  /** The computer player's revision of the run (absent before the column existed: 0). */
  ai_revision?: number;
  /** The variant with the original game's bugs fixed (absent before the column existed: the original). */
  fixed_bugs?: boolean;
  /** Which bugs (null: a run without a list, the five fixes `fixed_bugs` stood for). */
  bug_fixes?: BugFixId[] | null;
  cos: RunSubmission['cos'] | null;
  tag_cos: RunSubmission['tagCos'] | null;
  actions: RunSubmission['actions'] | null;
  /** Rules revision the game was started with, and what its device found (absent from older clients). */
  rules: number | null;
  claim: unknown;
}

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}
const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
const rest = async (path: string, init: RequestInit = {}): Promise<unknown> => {
  const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${path}`, { ...init, headers: { ...headers, ...(init.headers ?? {}) } });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
};

const runs = (await rest('runs?status=eq.pending&order=created_at&limit=100&select=id,map_id,map_version,level,seed,ai_revision,fixed_bugs,bug_fixes,cos,tag_cos,actions,rules,claim')) as PendingRun[];
let failed = 0;
for (const run of runs) {
  try {
    const id = encodeURIComponent(run.id);
    const [map] = (await rest(`maps?id=eq.${encodeURIComponent(run.map_id)}&select=data,version,daily_on`)) as { data: MapDef; version: number; daily_on: string | null }[];
    let fields: Record<string, unknown>;
    if (!map || map.version !== run.map_version) fields = { status: 'rejected', reason: 'version' };
    else {
      const sub = { cos: run.cos ?? [], tagCos: run.tag_cos ?? undefined, actions: run.actions ?? [] };
      const r = verifyRun(run.map_id, map.data, run.seed, run.level, run.ai_revision ?? 0, sub, { fixBugs: rowBugFixes(run), challenge: !!map.daily_on });
      if (r.ok) fields = { status: 'verified', won: r.value.won, days: r.value.days, units_lost: r.value.unitsLost, units_built: r.value.unitsBuilt, damage_dealt: r.value.damageDealt };
      else {
        const claim = checkClaim(run.claim);
        fields =
          claim && refusal(r.reason, run.rules, claim) === 'unverified'
            ? { status: 'unverified', reason: r.reason, won: true, days: claim.days, units_lost: claim.unitsLost }
            : { status: 'rejected', reason: r.reason };
      }
    }
    // Same columns the submit-run function sets; only a game still pending is written (the device may have finished it meanwhile).
    Object.assign(fields, { checkpoint: null, finished_at: new Date().toISOString() });
    await rest(`runs?id=eq.${id}&status=eq.pending`, { method: 'PATCH', body: JSON.stringify(fields) });
    console.log(run.id, fields.status, fields.reason ?? '');
  } catch (e) {
    // One broken game must not stop the others.
    failed++;
    console.error(run.id, e);
  }
}
console.log(`${runs.length} pending game(s) checked${failed ? `, ${failed} failed` : ''}.`);
if (failed) process.exitCode = 1;
