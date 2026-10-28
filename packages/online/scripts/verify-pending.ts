/**
 * Finishes the ranked games left "pending" (the device stops carrying the
 * replay on after a while, or was closed before the end). Run it anywhere Node runs, e.g. on a
 * schedule: SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… npm run verify:pending
 * (the service role key stays in that machine's environment, never in the repo).
 */
import { verifyRun } from '../src/validate.js';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}
const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
const rest = async (path: string, init: RequestInit = {}) => {
  const res = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...headers, ...(init.headers ?? {}) } });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
};

const runs = (await rest('runs?status=eq.pending&order=created_at&limit=100&select=*')) as Record<string, any>[];
for (const run of runs) {
  const [map] = (await rest(`maps?id=eq.${run.map_id}&select=data,version`)) as { data: any; version: number }[];
  let fields: Record<string, unknown>;
  if (!map || map.version !== run.map_version) fields = { status: 'rejected', reason: 'version' };
  else {
    const r = verifyRun(run.map_id, map.data, run.seed, run.level, { cos: run.cos ?? [], tagCos: run.tag_cos ?? undefined, actions: run.actions ?? [] });
    fields = r.ok
      ? { status: 'verified', won: r.value.won, days: r.value.days, units_lost: r.value.unitsLost, units_built: r.value.unitsBuilt, damage_dealt: r.value.damageDealt }
      : { status: 'rejected', reason: r.reason };
  }
  fields.checkpoint = null;
  await rest(`runs?id=eq.${run.id}`, { method: 'PATCH', body: JSON.stringify(fields) });
  console.log(run.id, fields.status, fields.reason ?? '');
}
console.log(`${runs.length} pending game(s) checked.`);
