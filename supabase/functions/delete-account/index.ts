// Deletes the caller's account at their own request (owner's decision of 03/12/2026, docs/RELEASE.md § 3):
// first the player resigns from their running online battles, played by the engine as any resignation
// (an SQL step cannot play a turn: docs/MATCHES.md § 5; a battle between devices has the server
// follow the turn order only, `resignDevices`); then the database rows (`delete_account`, one
// transaction: profile, cloud saves, games, marks, reports, push subscriptions; published maps kept with
// no author, battle seats kept with no player), then the sign-in itself with the auth server's admin
// API, which needs the service role. A failure between the steps leaves what the same call finishes
// (a battle already resigned is skipped, `delete_account` is then a no-op).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { admin, caller, fail, json, serve } from '../_shared/http.ts';
import { playMatch, resignDevices } from '../_shared/awm.js';
import { changeMatch } from '../_shared/matches.ts';

/** Resigns `me` from each running battle; a battle another write keeps busy fails the deletion, which the player retries. */
async function resignBattles(db: SupabaseClient, me: string): Promise<void> {
  const { data, error } = await db.from('match_seats').select('match_id, matches!inner(status)').eq('user_id', me).eq('matches.status', 'active');
  if (error) throw error;
  for (const { match_id: match } of data ?? []) {
    // The others are told (their turn, or the end) without a name: the account is about to go.
    const answer = await changeMatch(db, { match }, null, (l) => {
      const u = l.kind === 'devices' ? resignDevices(l.record, me) : playMatch(l.record, me, { op: 'resign', match });
      // Already out of it (defeated, or the battle just ended): nothing to play.
      if (!u.ok) return json({ ok: true });
      return { update: u.value, answer: () => json({ ok: true }) };
    });
    if (!answer.ok) throw new Error(`resign ${match}: ${answer.status}`);
  }
}

serve(async (body, req) => {
  // The client says it means it: a body sent by mistake to this address erases nothing.
  if (body.confirm !== true || Object.keys(body).length !== 1) return fail('invalid', 'confirm');
  const db = admin();
  const me = await caller(req, db);
  if (!me) return fail('signedOut', undefined, 401);
  await resignBattles(db, me);
  const { error } = await db.rpc('delete_account', { p_user: me });
  if (error) throw error;
  const { error: authError } = await db.auth.admin.deleteUser(me);
  if (authError) throw authError;
  return json({ ok: true });
});
