// Battle notices (docs/MATCHES.md § 6 and § 7), shared by the `match`, `match-tick` and `push`
// functions: the database says which subscriptions a change notifies (and records each notice once,
// `match_notice_targets`); each message is encrypted for its browser and signed with the server's
// VAPID key (packages/online/src/push, bundled in awm.js), then posted to the browser's push service.
// Sent after the answer (`later`): a slow push service never slows play.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { pushRequest } from './awm.js';

/** How a push service may reach the sender (RFC 8292 § 2.1): the game's site. */
const SUBJECT = 'https://endless-wars.netlify.app';
/** A push service that does not answer in this time is left; the notice is not sent again. */
const POST_TIMEOUT_MS = 10_000;

/** Who to tell and why (`MatchUpdate.notify` of the pure core, or a reminder of the clock). */
export interface Notice {
  seat: number;
  kind: 'turn' | 'ended' | 'joined' | 'reminder';
}

/** A live subscription and what to tell it. */
export interface Delivery {
  sub: { id: number; endpoint: string; p256dh: string; auth: string };
  notice: { k: Notice['kind'] | 'test'; m: string; map: string; by: string | null; lang: string };
}

interface Target {
  id: number;
  seat: number;
  kind: Notice['kind'];
  endpoint: string;
  p256dh: string;
  auth: string;
  lang: string;
}

interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

/** The server's VAPID key pair from Vault (scripts/push-secrets.ts put it there), read once per instance. */
let vapid: Promise<VapidKeys | null> | null = null;

function vapidKeys(db: SupabaseClient): Promise<VapidKeys | null> {
  vapid ??= (async () => {
    const { data, error } = await db.rpc('push_vapid_keys');
    if (error) throw error;
    return data?.publicKey && data?.privateKey ? { publicKey: data.publicKey, privateKey: data.privateKey } : null;
  })().catch((e) => {
    // Read again by the next notice rather than never.
    vapid = null;
    throw e;
  });
  return vapid;
}

/**
 * Posts each message; notes what was delivered and which subscriptions are gone for good (404, 410).
 * Returns how many push services took their message.
 */
export async function deliver(db: SupabaseClient, deliveries: Delivery[]): Promise<number> {
  if (!deliveries.length) return 0;
  const keys = await vapidKeys(db);
  if (!keys) {
    console.error('notices not sent: no VAPID keys in Vault');
    return 0;
  }
  const ok: number[] = [];
  const gone: number[] = [];
  await Promise.all(
    deliveries.map(async ({ sub, notice }) => {
      const req = await pushRequest(sub, notice, keys, SUBJECT, Date.now() / 1000);
      try {
        const res = await fetch(req.endpoint, { method: 'POST', headers: req.headers, body: req.body, signal: AbortSignal.timeout(POST_TIMEOUT_MS) });
        await res.body?.cancel();
        if (res.ok) ok.push(sub.id);
        else if (res.status === 404 || res.status === 410) gone.push(sub.id);
        else console.error('push service refused a notice', res.status);
      } catch (e) {
        // The push service is away: this notice is lost, the next one tries again.
        console.error('push service not reached', e);
      }
    }),
  );
  if (ok.length || gone.length) {
    const { error } = await db.rpc('push_sent', { p_ok: ok, p_gone: gone });
    if (error) throw error;
  }
  return ok.length;
}

/**
 * Tells the seats of `match` what `notices` say. `by`: the player whose request it was (named in the
 * notice), null for the clock's. Notices already sent are skipped by the database.
 */
export async function sendNotices(db: SupabaseClient, match: { id: string; mapName: string }, notices: Notice[], by: string | null): Promise<void> {
  if (!notices.length) return;
  const { data, error } = await db.rpc('match_notice_targets', { p_match: match.id, p_notices: notices });
  if (error) throw error;
  const targets: Target[] = data ?? [];
  if (!targets.length) return;
  let name: string | null = null;
  if (by) {
    const profile = await db.from('profiles').select('name').eq('id', by).maybeSingle();
    if (profile.error) throw profile.error;
    name = profile.data?.name ?? null;
  }
  await deliver(
    db,
    targets.map((t) => ({ sub: t, notice: { k: t.kind, m: match.id, map: match.mapName, by: t.kind === 'reminder' ? null : name, lang: t.lang } })),
  );
}

/** Supabase's edge runtime keeps the instance alive for work handed to it after the answer. */
declare const EdgeRuntime: { waitUntil(work: Promise<unknown>): void } | undefined;

/** Runs `work` after the answer is sent; its failure is logged, never answered. */
export function later(work: Promise<void>): void {
  const settled = work.catch((e) => console.error('notices not sent', e));
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(settled);
}
