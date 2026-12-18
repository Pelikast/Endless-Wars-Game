// Reading and writing online battles (docs/MATCHES.md § 5 and § 6), shared by the `match` and
// `delete-account` functions. One round trip reads a battle (`match_load`), one writes a change
// (`match_commit`, applied only on top of the version read); the rows are made by the same pure code
// as the client's (packages/online/src/match/rows.ts, bundled in awm.js).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { matchCommit, matchRow, matchSummary, recordOf, seatRows } from './awm.js';
import { CHECK_VIOLATION, fail, TOO_MANY, UNIQUE_VIOLATION } from './http.ts';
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

/** A battle as `match_load` reads it, with the version its write must apply on. */
export interface Loaded {
  record: RecordFields;
  rev: number;
  deadline: string | null;
  inviteExpires: string;
}

/** The battle by id, or by the hash of an invitation; null when there is none. */
export async function loadMatch(db: SupabaseClient, by: { match?: string; inviteHash?: string }): Promise<Loaded | null> {
  const { data, error } = await db.rpc('match_load', { p_match: by.match ?? null, p_invite_hash: by.inviteHash ?? null });
  if (error) throw error;
  if (!data) return null;
  const m = data.match;
  return { record: recordOf(m, m.invite_hash, data.seats, data.private), rev: m.rev, deadline: m.deadline_at, inviteExpires: m.invite_expires_at };
}

/** Refusals the database itself makes on a write: past a limit (PT429, the reason is its message), too large. */
function refusedWrite(error: { code?: string; message: string }): Response | null {
  if (error.code === TOO_MANY) return fail('invalid', error.message, 429);
  if (error.code === CHECK_VIOLATION) return fail('invalid', 'size');
  return null;
}

/**
 * A new battle (`createMatch`'s record, with the hash of its invitation): null once written, a
 * refusal to answer, or 'taken' when another battle holds the same invitation (the caller draws a new code).
 */
export async function createInDb(db: SupabaseClient, creator: string, record: { id: string; inviteHash: string }): Promise<Response | 'taken' | null> {
  const commit = matchCommit(null, { record, steps: [], reply: null }, Date.now());
  const { error } = await db.rpc('match_create', { p_match: record.id, p_creator: creator, p_invite_hash: record.inviteHash, p_commit: commit });
  if (!error) return null;
  if (error.code === UNIQUE_VIOLATION && error.message.includes('invite_hash')) return 'taken';
  const refused = refusedWrite(error);
  if (refused) return refused;
  throw error;
}

/** What a request makes of the battle it read: an answer at once (a refusal, a retry), or a change to write, then its answer. */
export type Decision = Response | { update: { record: unknown; steps: unknown[]; reply: unknown; notify: Notice[] }; answer: () => Response | Promise<Response> };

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
    const d = await decide(loaded);
    if (d instanceof Response) return d;
    const commit = matchCommit({ record: loaded.record, deadline: loaded.deadline }, d.update, Date.now());
    const { data, error } = await db.rpc('match_commit', { p_match: loaded.record.id, p_rev: loaded.rev, p_commit: commit });
    if (error) {
      const refused = refusedWrite(error);
      if (refused) return refused;
      throw error;
    }
    if (data === true) {
      later(sendNotices(db, { id: loaded.record.id, mapName: loaded.record.setup.map.name }, d.update.notify, actor));
      return d.answer();
    }
  }
  return fail('invalid', 'busy', 409);
}

/** The name of the player in a battle's first seat (its creator), null once their account is deleted. */
export async function creatorName(db: SupabaseClient, record: RecordFields): Promise<string | null> {
  const creator = record.seats[0]?.user;
  if (!creator) return null;
  const { data, error } = await db.from('profiles').select('name').eq('id', creator).maybeSingle();
  if (error) throw error;
  return data?.name ?? null;
}

/** The battle as the Battles tab lists it for `user`, the seats named from their profiles. */
export async function summaryOf(db: SupabaseClient, record: unknown, user: string): Promise<unknown> {
  const seats: { user_id: string | null }[] = seatRows(record);
  const ids = seats.flatMap((s) => (s.user_id ? [s.user_id] : []));
  const { data, error } = await db.from('profiles').select('id, name').in('id', ids);
  if (error) throw error;
  const names = new Map((data ?? []).map((p: { id: string; name: string }) => [p.id, p.name]));
  return matchSummary(matchRow(record, null), seats.map((s) => ({ ...s, name: s.user_id ? names.get(s.user_id) ?? null : null })), user);
}
