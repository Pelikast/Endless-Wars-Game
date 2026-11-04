import { beats, type Records } from '../records.js';

/**
 * How a slot of the device's progress and its cloud copy are brought together
 * (pure). The game slot: the newest revision wins; the records slot: the best
 * record of each mission is kept from both sides, so a better one is never lost.
 */

/** What the device knows of one slot. */
export interface SlotMeta {
  /** The revision the device's copy has (the cloud's when in step, ahead after local writes). */
  revision: number;
  /** Written on the device since the cloud last took it. */
  pending: boolean;
  /** The account the device's copy belongs to: null when written while signed out (it goes to the next account). */
  user: string | null;
}

/** The cloud's copy of a slot: `read` validates it on demand (undefined: unreadable, the next write replaces it). */
export interface RemoteSlot<T> {
  revision: number;
  read(): T | undefined;
}

/** What to do: write `apply` on the device, send `push` to the cloud, keep `meta`. */
export interface Decision<T> {
  meta: SlotMeta;
  apply?: T;
  push?: { revision: number; data: T };
}

/** Progress of another account waits for it (never sent to this one's cloud). */
const othersPending = (meta: SlotMeta, user: string) => meta.pending && meta.user !== null && meta.user !== user;

const push = <T>(data: T, revision: number, user: string): Decision<T> => ({ meta: { revision, pending: true, user }, push: { revision, data } });

/**
 * The game slot. The newest revision wins (a tie goes to the cloud); `keepLocal` (a game is on
 * screen) makes the device's copy win, since the next end of turn would overwrite the cloud's anyway.
 */
export function reconcileNewest<T>(local: T, meta: SlotMeta, remote: RemoteSlot<T> | null, user: string, keepLocal: boolean): Decision<T> {
  if (othersPending(meta, user)) return { meta };
  const mine = meta.user === user || meta.user === null;
  if (!remote) return mine && meta.pending ? push(local, meta.revision, user) : { meta };
  const ahead = mine && meta.pending && (meta.revision > remote.revision || keepLocal);
  if (ahead) return push(local, Math.max(meta.revision, remote.revision + 1), user);
  const behind = !mine || meta.pending || remote.revision > meta.revision;
  const theirs = behind && !keepLocal ? remote.read() : undefined;
  if (theirs !== undefined) return { meta: { revision: remote.revision, pending: false, user }, apply: theirs };
  // An unreadable cloud copy is overwritten by what the device has.
  if (mine && meta.pending) return push(local, Math.max(meta.revision, remote.revision + 1), user);
  return { meta };
}

/** Each mission's better record of the two (`a` on a tie). */
export function mergeRecords(a: Records, b: Records): Records {
  const out: Records = { ...b };
  for (const [id, rec] of Object.entries(a)) {
    const other = out[id];
    if (!other || !beats(other, rec)) out[id] = rec;
  }
  return out;
}

/** Same missions with the same records. */
export function sameRecords(a: Records, b: Records): boolean {
  const ids = Object.keys(a);
  return ids.length === Object.keys(b).length && ids.every((id) => JSON.stringify(a[id]) === JSON.stringify(b[id]));
}

/**
 * The records slot: both sides merged. Records of another account that the device already sent
 * give way to this account's (they are safe in that account's cloud); unsent ones wait for it.
 */
export function reconcileRecords(local: Records, meta: SlotMeta, remote: RemoteSlot<Records> | null, user: string): Decision<Records> {
  if (othersPending(meta, user)) return { meta };
  const theirs = remote?.read();
  if (meta.user !== null && meta.user !== user) {
    return remote && theirs ? { meta: { revision: remote.revision, pending: false, user }, apply: theirs } : { meta };
  }
  const merged = mergeRecords(local, theirs ?? {});
  const revision = Math.max(meta.revision, (remote?.revision ?? 0) + 1);
  const send = theirs ? !sameRecords(merged, theirs) : meta.pending || Object.keys(merged).length > 0;
  const decision: Decision<Records> = send ? push(merged, revision, user) : { meta: { revision: remote?.revision ?? meta.revision, pending: false, user } };
  return sameRecords(merged, local) ? decision : { ...decision, apply: merged };
}
