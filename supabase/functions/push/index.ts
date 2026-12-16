// The player's push subscriptions (docs/MATCHES.md § 6): keep this browser's, drop it, or send it a
// test notice. Every field goes through `checkPushCommand` (an endpoint only of a known push service:
// the server never posts to an address a player chose); a test goes only to one of the caller's own
// live subscriptions.
import { admin, caller, fail, json, serve } from '../_shared/http.ts';
import { checkPushCommand } from '../_shared/awm.js';
import { deliver } from '../_shared/notify.ts';

serve(async (body, req) => {
  const db = admin();
  const me = await caller(req, db);
  if (!me) return fail('signedOut', undefined, 401);
  const checked = checkPushCommand(body);
  if (!checked.ok) return fail('invalid', checked.reason);
  const r = checked.value;
  switch (r.op) {
    case 'subscribe': {
      const s = r.subscription;
      const { error } = await db.rpc('push_subscribe', { p_user: me, p_endpoint: s.endpoint, p_p256dh: s.p256dh, p_auth: s.auth, p_lang: r.lang });
      if (error) throw error;
      return json({ ok: true });
    }
    case 'unsubscribe': {
      const { error } = await db.rpc('push_unsubscribe', { p_user: me, p_endpoint: r.endpoint });
      if (error) throw error;
      return json({ ok: true });
    }
    default: {
      // A test notice.
      const { data, error } = await db
        .from('push_subscriptions')
        .select('id, endpoint, p256dh, auth')
        .eq('user_id', me)
        .eq('endpoint', r.endpoint)
        .is('disabled_at', null)
        .maybeSingle();
      if (error) throw error;
      if (!data) return fail('notFound', undefined, 404);
      // Sent before the answer: the player waits for this one, and is told if it could not leave.
      const sent = await deliver(db, [{ sub: data, notice: { k: 'test', m: '', map: '', by: null, lang: r.lang } }]);
      return json({ delivered: sent > 0 });
    }
  }
});
