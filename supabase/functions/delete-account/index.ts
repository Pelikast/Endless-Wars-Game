// Deletes the caller's account at their own request (owner's decision of 03/12/2026, docs/RELEASE.md § 3):
// the database rows first (`delete_account`, one transaction: profile, cloud saves, games, marks,
// reports; published maps kept with no author), then the sign-in itself with the auth server's admin
// API, which needs the service role. A failure between the two leaves an account with no data, which
// the same call finishes (`delete_account` is then a no-op).
import { admin, caller, fail, json, serve } from '../_shared/http.ts';

serve(async (body, req) => {
  // The client says it means it: a body sent by mistake to this address erases nothing.
  if (body.confirm !== true || Object.keys(body).length !== 1) return fail('invalid', 'confirm');
  const db = admin();
  const me = await caller(req, db);
  if (!me) return fail('signedOut', undefined, 401);
  const { error } = await db.rpc('delete_account', { p_user: me });
  if (error) throw error;
  const { error: authError } = await db.auth.admin.deleteUser(me);
  if (authError) throw authError;
  return json({ ok: true });
});
