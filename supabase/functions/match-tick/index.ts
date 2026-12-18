// The turn clock of online battles (docs/MATCHES.md § 6), called every 15 minutes by pg_cron through
// pg_net (migration 20261216150000) with the secret kept in Vault, which nothing else knows: a turn
// whose clock ran out ends (`timeoutMatch`, or `timeoutDevices` for a battle between devices: two in a
// row lose the battle), a seat is reminded 12 hours before its deadline, and invitations nobody
// answered in 14 days end their battle.
import { admin, fail, json, serve } from '../_shared/http.ts';
import { timeoutDevices, timeoutMatch } from '../_shared/awm.js';
import { changeMatch } from '../_shared/matches.ts';
import { sendNotices } from '../_shared/notify.ts';

/** Battles handled per call at most: the next call, 15 minutes later, takes the rest. */
const BATCH = 50;
/** The cron's secret is 32 random bytes (scripts/push-secrets.ts): anything shorter is a set-up mistake. */
const MIN_SECRET = 32;

/** Whether two texts are equal, compared through their digests so that the time taken tells nothing of the secret. */
async function sameSecret(given: string, secret: string): Promise<boolean> {
  const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [a, b] = await Promise.all([digest(given), digest(secret)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

interface Due {
  overdue: string[];
  remind: { match: string; seat: number; map: string }[];
}

serve(async (_body, req) => {
  const db = admin();
  const { data: secret, error } = await db.rpc('match_tick_secret');
  if (error) throw error;
  if (typeof secret !== 'string' || secret.length < MIN_SECRET || !(await sameSecret(req.headers.get('x-tick-secret') ?? '', secret))) {
    return fail('notOwner', undefined, 403);
  }
  const due = await db.rpc('match_tick_due', { p_limit: BATCH });
  if (due.error) throw due.error;
  const { overdue, remind }: Due = due.data;
  let timedOut = 0;
  for (const match of overdue) {
    // Decided again when another write came first: only the last decision counts.
    let played = false;
    const answer = await changeMatch(db, { match }, null, (l) => {
      played = false;
      // The turn changed hands meanwhile (a new clock), or the battle ended.
      if (!l.deadline || Date.parse(l.deadline) > Date.now()) return json({ ok: true });
      const u = l.kind === 'devices' ? timeoutDevices(l.record) : timeoutMatch(l.record);
      if (!u.ok) return json({ ok: true });
      played = true;
      return { update: u.value, answer: () => json({ ok: true }) };
    });
    if (!answer.ok) console.error('turn clock not played', match, answer.status);
    else if (played) timedOut++;
  }
  for (const r of remind) await sendNotices(db, { id: r.match, mapName: r.map }, [{ seat: r.seat, kind: 'reminder' }], null);
  const expired = await db.rpc('match_expire_invites');
  if (expired.error) throw expired.error;
  return json({ timedOut, reminded: remind.length, expired: expired.data });
});
