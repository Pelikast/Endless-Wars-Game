// Reading and writing online battles (docs/MATCHES.md § 5, § 6 and § 13), shared by the `match`,
// `match-tick` and `delete-account` functions. One round trip reads a battle (`match_load`), one writes
// a change (`match_commit`, or `match_device_commit` for a battle between devices, applied only on top
// of the version read); the rows are made by the same pure code as the client's
// (packages/online/src/match/rows.ts and devices/rows.ts, bundled in awm.js).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { deviceMatchRow, deviceRecordOf, devicesCommit, deviceSeatRows, matchCommit, matchRow, matchSummary, planWithdrawal, recordOf, seatRows } from './awm.js';
import { CHECK_VIOLATION, fail, json, TOO_MANY, UNIQUE_VIOLATION } from './http.ts';
import { later, sendNotices, type Notice } from './notify.ts';

/** Tries of a change whose write lost the race to another one (each reloads the battle and decides again). */
const ATTEMPTS = 3;

/** The fields of the pure core's `MatchRecord` read here (awm.js is bundled JavaScript: its own types are not visible). */
export interface RecordFields {
  id: string;
  mapId: string | null;
  setup: { map: { name: string }; settings: unknown };
  seats: ({ user: string | null; co: string | null; tagCo: string | null } | null)[];
  state: unknown;
}

/** The fields of the pure core's `DeviceRecord` read here. */
export interface DeviceFields {
  id: string;
  mapId: string | null;
  setup: { source: { mapId: string | null; map: unknown } | { rom: unknown }; plan: unknown; settings: unknown; base: string; armies: string[] };
  seats: ({ user: string | null; co: string | null; tagCo: string | null } | null)[];
  progress: unknown;
}

/** What a loaded battle has whatever its kind: the version its write must apply on, and what the rows say of it. */
interface LoadedCommon {
  rev: number;
  deadline: string | null;
  inviteExpires: string;
  /** The map's name for the notices ('' for a ROM map, which the server does not hold). */
  mapName: string;
  /** Whether the last seat was taken (the game began). */
  started: boolean;
  /** Who made it, null once their account is deleted. */
  creator: string | null;
  /** Cancelled by its creator before it started (`matches.status`, which the pure core's record does not carry). */
  cancelled: boolean;
}

/** A battle as `match_load` reads it, whichever kind it is, with the version its write must apply on. */
export type Loaded = (LoadedCommon & { kind: 'referee'; record: RecordFields }) | (LoadedCommon & { kind: 'devices'; record: DeviceFields });

/** The battle by id, or by the hash of an invitation; null when there is none. */
export async function loadMatch(db: SupabaseClient, by: { match?: string; inviteHash?: string }): Promise<Loaded | null> {
  const { data, error } = await db.rpc('match_load', { p_match: by.match ?? null, p_invite_hash: by.inviteHash ?? null });
  if (error) throw error;
  if (!data) return null;
  const m = data.match;
  const common = { rev: m.rev, deadline: m.deadline_at, inviteExpires: m.invite_expires_at, mapName: m.map_name, creator: m.creator, cancelled: m.status === 'cancelled' };
  if (m.kind === 'devices') {
    const record = deviceRecordOf(m, m.invite_hash, data.seats, data.shared, data.turn);
    return { ...common, kind: 'devices', record, started: record.progress !== null };
  }
  const record = recordOf(m, m.invite_hash, data.seats, data.private);
  return { ...common, kind: 'referee', record, started: !!record.state };
}

/** Refusals the database itself makes on a write: past a limit (PT429, the reason is its message), too large. */
function refusedWrite(error: { code?: string; message: string }): Response | null {
  if (error.code === TOO_MANY) return fail('invalid', error.message, 429);
  if (error.code === CHECK_VIOLATION) return fail('invalid', 'size');
  return null;
}

/**
 * A new battle (`createMatch`'s or `createDevicesMatch`'s record, with the hash of its invitation):
 * null once written, a refusal to answer, or 'taken' when another battle holds the same invitation
 * (the caller draws a new code).
 */
export async function createInDb(db: SupabaseClient, creator: string, record: { id: string; inviteHash: string }, kind: Loaded['kind']): Promise<Response | 'taken' | null> {
  const devices = kind === 'devices';
  const commit = devices ? devicesCommit(null, { record, entry: null }, Date.now()) : matchCommit(null, { record, steps: [], reply: null }, Date.now());
  const { error } = await db.rpc(devices ? 'match_device_create' : 'match_create', { p_match: record.id, p_creator: creator, p_invite_hash: record.inviteHash, p_commit: commit });
  if (!error) return null;
  if (error.code === UNIQUE_VIOLATION && error.message.includes('invite_hash')) return 'taken';
  const refused = refusedWrite(error);
  if (refused) return refused;
  throw error;
}

/**
 * What a request makes of the battle it read: an answer at once (a refusal, a retry), or a change to
 * write, then its answer. A change is the pure core's `MatchUpdate` (steps for each seat) or, for a
 * battle between devices, its `DeviceUpdate` (a log entry, or none for a join).
 */
export type Decision = Response | { update: { record: unknown; steps?: unknown[]; entry?: unknown; reply: unknown; notify: Notice[] }; answer: () => Response | Promise<Response> };

/**
 * Reads the battle, lets `decide` play the request on it, and writes the change on top of the
 * version read; when another write came first, the battle is read again and the request decided
 * anew (the pure core then refuses what no longer holds: `stale`, `started`, or answers a retry).
 * Once written, the seats the change concerns are notified after the answer; `actor`: the player
 * whose request it is (named in the notices), null for the clock.
 */
export async function changeMatch(
  db: SupabaseClient,
  by: { match?: string; inviteHash?: string },
  actor: string | null,
  decide: (l: Loaded) => Decision | Promise<Decision>,
): Promise<Response> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const loaded = await loadMatch(db, by);
    if (!loaded) return fail('notFound', undefined, 404);
    // Nothing is played, joined or sent on a cancelled battle (withdrawals have their own path).
    if (loaded.cancelled) return fail('invalid', 'cancelled');
    const d = await decide(loaded);
    if (d instanceof Response) return d;
    const before = { record: loaded.record, deadline: loaded.deadline };
    const devices = loaded.kind === 'devices';
    const commit = devices ? devicesCommit(before, d.update, Date.now()) : matchCommit(before, d.update, Date.now());
    const { data, error } = await db.rpc(devices ? 'match_device_commit' : 'match_commit', { p_match: loaded.record.id, p_rev: loaded.rev, p_commit: commit });
    if (error) {
      const refused = refusedWrite(error);
      if (refused) return refused;
      throw error;
    }
    if (data === true) {
      later(sendNotices(db, { id: loaded.record.id, mapName: loaded.mapName }, d.update.notify, actor));
      return d.answer();
    }
  }
  return fail('invalid', 'busy', 409);
}

/**
 * The creator cancels a battle that has not started (`cancel`), or a player who joined takes their seat
 * back (`leave`): decided by `planWithdrawal` on what was read, written by `match_cancel` / `match_leave`
 * on top of the version read (a join arriving at the same time moves it: the battle is read again and
 * the request decided anew, so the join wins or the refusal is told). A retry of a cancellation after a
 * lost answer is answered as the first time; the database guards re-check the role and the state.
 */
export async function withdrawMatch(db: SupabaseClient, match: string, me: string, op: 'cancel' | 'leave'): Promise<Response> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const loaded = await loadMatch(db, { match });
    if (!loaded) return fail('notFound', undefined, 404);
    const plan = planWithdrawal(op, loaded.record, loaded, me);
    if (!plan.ok) return fail('invalid', plan.reason);
    if (plan.value.done) return json({ ok: true });
    const { data, error } = await db.rpc(op === 'cancel' ? 'match_cancel' : 'match_leave', { p_match: match, p_rev: loaded.rev, p_user: me });
    if (error) throw error;
    if (data === true) return json({ ok: true });
  }
  return fail('invalid', 'busy', 409);
}

/** The name of the player who made a battle, null once their account is deleted. */
export async function creatorName(db: SupabaseClient, loaded: Loaded): Promise<string | null> {
  if (!loaded.creator) return null;
  const { data, error } = await db.from('profiles').select('name').eq('id', loaded.creator).maybeSingle();
  if (error) throw error;
  return data?.name ?? null;
}

/** The battle as the Battles tab lists it for `user`, the seats named from their profiles (a computer seat has none). */
export async function summaryOf(db: SupabaseClient, record: unknown, user: string, kind: Loaded['kind']): Promise<unknown> {
  const devices = kind === 'devices';
  const seats: { user_id: string | null }[] = devices ? deviceSeatRows(record) : seatRows(record);
  const ids = seats.flatMap((s) => (s.user_id ? [s.user_id] : []));
  const { data, error } = await db.from('profiles').select('id, name').in('id', ids);
  if (error) throw error;
  const names = new Map((data ?? []).map((p: { id: string; name: string }) => [p.id, p.name]));
  const row = devices ? deviceMatchRow(record, null) : matchRow(record, null);
  return matchSummary(row, seats.map((s) => ({ ...s, name: s.user_id ? names.get(s.user_id) ?? null : null })), user);
}
