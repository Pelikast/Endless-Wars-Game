// The one writer of online battles (docs/MATCHES.md § 6): create, peek, join, act, undo, resign, rematch.
// Every field goes through `checkMatchRequest`, every order through the engine (`playMatch`); the
// full game, its seed and its log stay in `match_private`, each seat gets its own view.
// The seats a change concerns (`update.notify`, decided by the pure core) are notified after the
// answer (_shared/notify.ts).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { admin, caller, fail, json, serve } from '../_shared/http.ts';
import { checkMatchMap, checkMatchRequest, createMatch, drawCode, joinMatch, joinRefusal, matchPreview, playMatch, seatsOf, sha256Hex } from '../_shared/awm.js';
import { changeMatch, createInDb, creatorName, loadMatch, summaryOf, type Loaded } from '../_shared/matches.ts';

/** Codes drawn for a new battle at most: a second one only when the first one's hash is taken (40 random bits collide rarely). */
const CODE_ATTEMPTS = 2;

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

/** A new battle, the caller in seat 0; the answer carries the invitation's code, which only its hash outlives. */
async function create(db: SupabaseClient, me: string, source: { mapId: string | null; map: unknown }, seats: Seats): Promise<Response> {
  const refused = await refusal(db, me, true);
  if (refused) return refused;
  const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
  const seed = new DataView(random(4).buffer).getUint32(0) >>> 1;
  for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt++) {
    const code = drawCode(random);
    const draw = { id: crypto.randomUUID(), seed, inviteHash: await sha256Hex(code) };
    const made = createMatch(draw, me, source, seats.settings, seats.co, seats.tagCo);
    if (!made.ok) return fail('invalid', made.reason);
    const failed = await createInDb(db, me, made.value);
    // `token` too: clients before 0.3.0 read it to make their link, whose `?join=` a newer client reads as the code.
    if (failed !== 'taken') return failed ?? json({ match: await summaryOf(db, made.value, me), code, token: code });
  }
  return fail('invalid', 'busy', 409);
}

/** An open battle whose invitation ran out (a started one is joined or full, not expired). */
const expired = (l: Loaded) => !l.record.state && Date.parse(l.inviteExpires) <= Date.now();

/**
 * The battle an invitation opens, or the answer to give. Guessing codes is what the limit is for:
 * past 20 misses an hour the caller is refused without a lookup (`match_join_blocked`), and each miss counts.
 */
async function invitedMatch(db: SupabaseClient, me: string, code: string): Promise<{ loaded: Loaded } | { answer: Response }> {
  const blocked = await db.rpc('match_join_blocked', { p_user: me });
  if (blocked.error) throw blocked.error;
  if (blocked.data === true) return { answer: fail('invalid', 'rate', 429) };
  const loaded = await loadMatch(db, { inviteHash: await sha256Hex(code) });
  if (loaded) return { loaded };
  const { error } = await db.rpc('match_join_failed', { p_user: me });
  if (error) throw error;
  return { answer: fail('notFound', undefined, 404) };
}

/** What an invitation shows before it is taken: the battle's map and game, its creator, how many seats are taken. */
async function peek(db: SupabaseClient, me: string, code: string): Promise<Response> {
  const found = await invitedMatch(db, me, code);
  if ('answer' in found) return found.answer;
  const { loaded } = found;
  const reason = expired(loaded) ? 'expired' : joinRefusal(loaded.record, me);
  return reason ? fail('invalid', reason) : json(matchPreview(loaded.record, await creatorName(db, loaded.record)));
}

async function join(db: SupabaseClient, me: string, req: { code: string; co: string | null; tagCo?: string | null }): Promise<Response> {
  const found = await invitedMatch(db, me, req.code);
  if ('answer' in found) return found.answer;
  const refused = await refusal(db, me, false);
  if (refused) return refused;
  return changeMatch(db, { match: found.loaded.record.id }, me, (l) => {
    if (expired(l)) return fail('invalid', 'expired');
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
    case 'peek':
      return peek(db, me, r.code);
    case 'join':
      return join(db, me, r);
    case 'rematch':
      return rematch(db, me, r.match);
    default:
      return order(db, me, r);
  }
});
