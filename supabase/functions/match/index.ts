// The one writer of online battles (docs/MATCHES.md § 6): create, join, act, undo, resign, rematch.
// Every field goes through `checkMatchRequest`, every order through the engine (`playMatch`); the
// full game, its seed and its log stay in `match_private`, each seat gets its own view.
// The seats a change concerns (`update.notify`, decided by the pure core) are notified after the
// answer (_shared/notify.ts).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { admin, caller, fail, json, serve } from '../_shared/http.ts';
import { checkMatchMap, checkMatchRequest, createMatch, joinMatch, playMatch, seatsOf, sha256Hex, toBase64Url } from '../_shared/awm.js';
import { changeMatch, createInDb, loadMatch, summaryOf } from '../_shared/matches.ts';

/** Random bytes of an invitation token: 128 bits, kept only hashed. */
const TOKEN_BYTES = 16;

interface Seats {
  settings: unknown;
  co: string | null;
  tagCo: string | null;
}

/** Asks the database's limits before the engine runs (they are asked again on the write itself). */
async function refusal(db: SupabaseClient, me: string, isNew: boolean): Promise<Response | null> {
  const { data, error } = await db.rpc('match_refusal', { p_user: me, p_new: isNew });
  if (error) throw error;
  return typeof data === 'string' ? fail('invalid', data, 429) : null;
}

/** A published map a battle may be played on: visible to the caller, and checked as for publication. */
async function publishedMap(db: SupabaseClient, me: string, mapId: string): Promise<{ ok: true; map: unknown } | { ok: false; answer: Response }> {
  const { data, error } = await db.from('maps').select('data, hidden, owner').eq('id', mapId).maybeSingle();
  if (error) throw error;
  if (!data || (data.hidden && data.owner !== me)) return { ok: false, answer: fail('notFound', undefined, 404) };
  const checked = checkMatchMap(data.data);
  return checked.ok ? { ok: true, map: checked.value } : { ok: false, answer: fail('invalid', checked.reason) };
}

/** A new battle, the caller in seat 0; the answer carries the invitation's token, which only its hash outlives. */
async function create(db: SupabaseClient, me: string, source: { mapId: string | null; map: unknown }, seats: Seats): Promise<Response> {
  const refused = await refusal(db, me, true);
  if (refused) return refused;
  const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
  const token = toBase64Url(random(TOKEN_BYTES));
  const seed = new DataView(random(4).buffer).getUint32(0) >>> 1;
  const draw = { id: crypto.randomUUID(), seed, inviteHash: await sha256Hex(token) };
  const made = createMatch(draw, me, source, seats.settings, seats.co, seats.tagCo);
  if (!made.ok) return fail('invalid', made.reason);
  const failed = await createInDb(db, me, made.value);
  return failed ?? json({ match: await summaryOf(db, made.value, me), token });
}

async function join(db: SupabaseClient, me: string, req: { token: string; co: string | null; tagCo?: string | null }): Promise<Response> {
  const refused = await refusal(db, me, false);
  if (refused) return refused;
  return changeMatch(db, { inviteHash: await sha256Hex(req.token) }, me, (l) => {
    if (!l.record.state && Date.parse(l.inviteExpires) <= Date.now()) return fail('invalid', 'expired');
    const u = joinMatch(l.record, me, req.co, req.tagCo ?? null);
    if (!u.ok) return fail('invalid', u.reason);
    return { update: u.value, answer: async () => json(await summaryOf(db, u.value.record, me)) };
  });
}

/** The same map and settings again, the caller in seat 0 with their CO, the others invited anew. */
async function rematch(db: SupabaseClient, me: string, match: string): Promise<Response> {
  const loaded = await loadMatch(db, { match });
  if (!loaded) return fail('notFound', undefined, 404);
  const r = loaded.record;
  const [seat] = seatsOf(r, me);
  if (seat === undefined) return fail('invalid', 'notParticipant');
  const mine = r.seats[seat];
  const seats = { settings: r.setup.settings, co: mine?.co ?? null, tagCo: mine?.tagCo ?? null };
  if (!r.mapId) {
    const map = checkMatchMap(r.setup.map);
    return map.ok ? create(db, me, { mapId: null, map: map.value }, seats) : fail('invalid', map.reason);
  }
  const published = await publishedMap(db, me, r.mapId);
  return published.ok ? create(db, me, { mapId: r.mapId, map: published.map }, seats) : published.answer;
}

/** An order, an undo or a resignation: the caller's own step back (nothing for a resignation). */
function order(db: SupabaseClient, me: string, req: { op: 'act' | 'undo' | 'resign'; match: string }): Promise<Response> {
  return changeMatch(db, { match: req.match }, me, (l) => {
    const u = playMatch(l.record, me, req);
    if (!u.ok) return fail('invalid', u.reason);
    // A retry of the last order after a lost answer: the same answer, nothing played twice.
    if (u.value.record === l.record) return json(u.value.reply);
    return { update: u.value, answer: () => json(req.op === 'resign' ? { ok: true } : u.value.reply) };
  });
}

serve(async (body, req) => {
  const db = admin();
  const me = await caller(req, db);
  if (!me) return fail('signedOut', undefined, 401);
  const checked = checkMatchRequest(body);
  if (!checked.ok) return fail('invalid', checked.reason);
  const r = checked.value;
  switch (r.op) {
    case 'create': {
      const seats = { settings: r.settings, co: r.co, tagCo: r.tagCo ?? null };
      if (!r.mapId) return create(db, me, { mapId: null, map: r.map }, seats);
      const published = await publishedMap(db, me, r.mapId);
      return published.ok ? create(db, me, { mapId: r.mapId, map: published.map }, seats) : published.answer;
    }
    case 'join':
      return join(db, me, r);
    case 'rematch':
      return rematch(db, me, r.match);
    default:
      return order(db, me, r);
  }
});
