// The one writer of online battles (docs/MATCHES.md § 6 and § 13): create, createDevices, peek, join,
// act, undo, turn, resign, cancel, leave, rematch. Every field goes through `checkMatchRequest`. A server-refereed
// battle's every order goes through the engine (`playMatch`); its full game, its seed and its log stay
// in `match_private`, each seat gets its own view. A battle between devices never runs the engine here:
// the server follows the turn order and relays the chunks the devices send (`submitDevicesTurn`).
// The seats a change concerns (`update.notify`, decided by the pure core) are notified after the
// answer (_shared/notify.ts).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { admin, caller, fail, json, serve } from '../_shared/http.ts';
import {
  challengeIsOpen,
  checkMatchMap,
  checkMatchRequest,
  createDevicesMatch,
  createMatch,
  devicesJoinRefusal,
  devicesPreview,
  drawCode,
  joinDevicesMatch,
  joinMatch,
  joinRefusal,
  matchPreview,
  playMatch,
  resignDevices,
  seatsOf,
  sha256Hex,
  submitDevicesTurn,
  teamsOf,
} from '../_shared/awm.js';
import { changeMatch, createInDb, creatorName, loadMatch, summaryOf, withdrawMatch, type DeviceFields, type Loaded, type RecordFields } from '../_shared/matches.ts';

/** Codes drawn for a new battle at most: a second one only when the first one's hash is taken (40 random bits collide rarely). */
const CODE_ATTEMPTS = 2;

interface Seats {
  settings: unknown;
  co: string | null;
  tagCo: string | null;
  /** The host's teams (absent: the map's own). */
  teams?: number[];
}

/** Asks the database's limits before the engine runs (they are asked again on the write itself). */
async function refusal(db: SupabaseClient, me: string, isNew: boolean): Promise<Response | null> {
  const { data, error } = await db.rpc('match_refusal', { p_user: me, p_new: isNew });
  if (error) throw error;
  return typeof data === 'string' ? fail('invalid', data, 429) : null;
}

/** A published map a battle may be played on: visible to the caller, and checked as for publication (`checkMatchMap`). */
async function publishedMap(db: SupabaseClient, me: string, mapId: string): Promise<{ ok: true; map: unknown } | { ok: false; answer: Response }> {
  const { data, error } = await db.from('maps').select('data, hidden, owner, daily_on').eq('id', mapId).maybeSingle();
  if (error) throw error;
  // A challenge of the day not open yet is nobody's to see, a battle's players included.
  const unopened = !!data?.daily_on && !challengeIsOpen(data.daily_on, new Date());
  if (!data || unopened || (data.hidden && data.owner !== me)) return { ok: false, answer: fail('notFound', undefined, 404) };
  const checked = checkMatchMap(data.data);
  return checked.ok ? { ok: true, map: checked.value } : { ok: false, answer: fail('invalid', checked.reason) };
}

/** What a new battle's record holds for the function: its id and invitation hash (the pure core's `MatchRecord` or `DeviceRecord`). */
type Made = { id: string; inviteHash: string };

/**
 * A new battle, made by `make` from what the server draws (its id, seed and invitation hash); the
 * answer carries the invitation's code, which only its hash outlives.
 */
async function open(db: SupabaseClient, me: string, kind: Loaded['kind'], make: (draw: { id: string; seed: number; inviteHash: string }) => { ok: true; value: Made } | { ok: false; reason: string }): Promise<Response> {
  const refused = await refusal(db, me, true);
  if (refused) return refused;
  const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
  const seed = new DataView(random(4).buffer).getUint32(0) >>> 1;
  for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt++) {
    const code = drawCode(random);
    const draw = { id: crypto.randomUUID(), seed, inviteHash: await sha256Hex(code) };
    const made = make(draw);
    if (!made.ok) return fail('invalid', made.reason);
    const failed = await createInDb(db, me, made.value, kind);
    // `token` too: clients before 0.3.0 read it to make their link, whose `?join=` a newer client reads as the code.
    if (failed !== 'taken') return failed ?? json({ match: await summaryOf(db, made.value, me, kind), code, token: code });
  }
  return fail('invalid', 'busy', 409);
}

/** A new server-refereed battle, the caller in seat 0. */
function create(db: SupabaseClient, me: string, source: { mapId: string | null; map: unknown }, seats: Seats): Promise<Response> {
  return open(db, me, 'referee', (draw) => createMatch(draw, me, source, seats.settings, seats.co, seats.tagCo, seats.teams));
}

/** What `createDevicesMatch` is made from, as a request or a rematch says it. */
interface DevicesSeats {
  plan: unknown;
  seat: number;
  settings: unknown;
  base: string;
  armies: string[] | undefined;
  co: string | null;
  tagCo: string | null;
}

/** A new battle between devices on a source the server has already checked or does not hold (a ROM's fingerprint). */
function createDevices(db: SupabaseClient, me: string, source: unknown, d: DevicesSeats): Promise<Response> {
  return open(db, me, 'devices', (draw) => createDevicesMatch(draw, me, source, d.plan, d.seat, d.settings, d.base, d.armies, d.co, d.tagCo));
}

/** The source of a `createDevices` request as the server keeps it: a ROM's fingerprint, a published map loaded and checked, or the caller's own map (already checked by the request). */
async function devicesSource(db: SupabaseClient, me: string, source: { rom?: unknown; mapId?: string; map?: unknown }): Promise<{ ok: true; source: unknown } | { ok: false; answer: Response }> {
  if (source.rom) return { ok: true, source: { rom: source.rom } };
  if (source.map) return { ok: true, source: { mapId: null, map: source.map } };
  const published = await publishedMap(db, me, source.mapId ?? '');
  return published.ok ? { ok: true, source: { mapId: source.mapId, map: published.map } } : published;
}

/** An open battle whose invitation ran out (a started one is joined or full, not expired). */
const expired = (l: Loaded) => !l.started && Date.parse(l.inviteExpires) <= Date.now();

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
  if (loaded.cancelled) return fail('invalid', 'cancelled');
  const reason = expired(loaded) ? 'expired' : loaded.kind === 'devices' ? devicesJoinRefusal(loaded.record, me) : joinRefusal(loaded.record, me);
  if (reason) return fail('invalid', reason);
  const creator = await creatorName(db, loaded);
  return json(loaded.kind === 'devices' ? devicesPreview(loaded.record, creator) : matchPreview(loaded.record, creator));
}

async function join(db: SupabaseClient, me: string, req: { code: string; co: string | null; tagCo?: string | null; fingerprint?: unknown }): Promise<Response> {
  const found = await invitedMatch(db, me, req.code);
  if ('answer' in found) return found.answer;
  const refused = await refusal(db, me, false);
  if (refused) return refused;
  return changeMatch(db, { match: found.loaded.record.id }, me, (l) => {
    if (expired(l)) return fail('invalid', 'expired');
    // A battle between devices on a ROM's map asks the joiner's device to own the same map (`fingerprint`).
    const u = l.kind === 'devices' ? joinDevicesMatch(l.record, me, req.co, req.tagCo ?? null, req.fingerprint ?? null) : joinMatch(l.record, me, req.co, req.tagCo ?? null);
    if (!u.ok) return fail('invalid', u.reason);
    return { update: u.value, answer: async () => json(await summaryOf(db, u.value.record, me, l.kind)) };
  });
}

/** The same map and settings again, the caller in seat 0 with their CO, the others invited anew. */
async function rematchReferee(db: SupabaseClient, me: string, r: RecordFields, seat: number): Promise<Response> {
  const mine = r.seats[seat];
  // The snapshot's teams (the host's, or the map's own) go with the published map loaded again.
  const seats = { settings: r.setup.settings, co: mine?.co ?? null, tagCo: mine?.tagCo ?? null, teams: teamsOf(r.setup.map) };
  if (!r.mapId) {
    const map = checkMatchMap(r.setup.map);
    return map.ok ? create(db, me, { mapId: null, map: map.value }, seats) : fail('invalid', map.reason);
  }
  const published = await publishedMap(db, me, r.mapId);
  return published.ok ? create(db, me, { mapId: r.mapId, map: published.map }, seats) : published.answer;
}

/**
 * The same source (a ROM's fingerprint, a published map loaded again, the caller's own map), plan,
 * settings, game and armies again, the caller in the seat they held and the others invited anew;
 * the seed and the code are new (`open` draws them).
 */
async function rematchDevices(db: SupabaseClient, me: string, r: DeviceFields, seat: number): Promise<Response> {
  const mine = r.seats[seat];
  const { source, plan, settings, base, armies } = r.setup;
  let again: unknown;
  if ('rom' in source) {
    again = { rom: source.rom };
  } else if (source.mapId) {
    // The published map may have changed or been hidden since: it is loaded and checked again.
    const published = await publishedMap(db, me, source.mapId);
    if (!published.ok) return published.answer;
    again = { mapId: source.mapId, map: published.map };
  } else {
    const own = checkMatchMap(source.map);
    if (!own.ok) return fail('invalid', own.reason);
    again = { mapId: null, map: own.value };
  }
  return createDevices(db, me, again, { plan, seat, settings, base, armies, co: mine?.co ?? null, tagCo: mine?.tagCo ?? null });
}

async function rematch(db: SupabaseClient, me: string, match: string): Promise<Response> {
  const loaded = await loadMatch(db, { match });
  if (!loaded) return fail('notFound', undefined, 404);
  if (loaded.cancelled) return fail('invalid', 'cancelled');
  const [seat] = seatsOf(loaded.record, me);
  if (seat === undefined) return fail('invalid', 'notParticipant');
  return loaded.kind === 'devices' ? rematchDevices(db, me, loaded.record, seat) : rematchReferee(db, me, loaded.record, seat);
}

/** An order or an undo on a server-refereed battle: the caller's own step back. A battle between devices has neither (`kind`). */
function order(db: SupabaseClient, me: string, req: { op: 'act' | 'undo'; match: string }): Promise<Response> {
  return changeMatch(db, { match: req.match }, me, (l) => {
    if (l.kind !== 'referee') return fail('invalid', 'kind');
    const u = playMatch(l.record, me, req);
    if (!u.ok) return fail('invalid', u.reason);
    // A retry of the last order after a lost answer: the same answer, nothing played twice.
    if (u.value.record === l.record) return json(u.value.reply);
    return { update: u.value, answer: () => json(u.value.reply) };
  });
}

/** A chunk of army turns from the device whose turn it is, on a battle between devices (`kind` on a server-refereed one). */
function turn(db: SupabaseClient, me: string, req: { op: 'turn'; match: string }): Promise<Response> {
  return changeMatch(db, { match: req.match }, me, (l) => {
    if (l.kind !== 'devices') return fail('invalid', 'kind');
    const u = submitDevicesTurn(l.record, me, req);
    if (!u.ok) return fail('invalid', u.reason);
    // A retry of the last chunk after a lost answer: the same answer, nothing written twice.
    if (u.value.record === l.record) return json(u.value.reply);
    return { update: u.value, answer: () => json(u.value.reply) };
  });
}

/** A resignation, whichever the kind of the battle: nothing is answered back but `ok`. */
function resign(db: SupabaseClient, me: string, req: { match: string }): Promise<Response> {
  return changeMatch(db, { match: req.match }, me, (l) => {
    const u = l.kind === 'devices' ? resignDevices(l.record, me) : playMatch(l.record, me, { op: 'resign', match: req.match });
    if (!u.ok) return fail('invalid', u.reason);
    return { update: u.value, answer: () => json({ ok: true }) };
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
      const seats = { settings: r.settings, co: r.co, tagCo: r.tagCo ?? null, teams: r.teams };
      if (!r.mapId) return create(db, me, { mapId: null, map: r.map }, seats);
      const published = await publishedMap(db, me, r.mapId);
      return published.ok ? create(db, me, { mapId: r.mapId, map: published.map }, seats) : published.answer;
    }
    case 'peek':
      return peek(db, me, r.code);
    case 'join':
      return join(db, me, r);
    case 'createDevices': {
      const found = await devicesSource(db, me, r.source);
      return found.ok ? createDevices(db, me, found.source, { plan: r.plan, seat: r.seat, settings: r.settings, base: r.base, armies: r.armies, co: r.co, tagCo: r.tagCo ?? null }) : found.answer;
    }
    case 'rematch':
      return rematch(db, me, r.match);
    case 'act':
    case 'undo':
      return order(db, me, r);
    case 'turn':
      return turn(db, me, r);
    case 'resign':
      return resign(db, me, r);
    case 'cancel':
    case 'leave':
      return withdrawMatch(db, r.match, me, r.op);
    default:
      return fail('invalid', 'op');
  }
});
