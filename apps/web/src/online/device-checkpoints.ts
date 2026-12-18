import type { DeviceCheckpoint } from '@awm/online';
import { openDatabase, transactOn } from '../idb.js';

/**
 * The position of each battle between devices this device last presented whole (docs/MATCHES.md § 13):
 * opened again later, the log is replayed from it (the server sends only the entries after it) and what
 * came since is presented step by step. Kept in IndexedDB like the seen views of server battles
 * (`seen-views.ts`); a lost or unreadable one only means replaying the whole log, as the first time.
 * Kept per battle and player, with the seat it was kept for.
 */

const DB = 'awm-match-devices';
const STORE = 'checkpoints';
/** Battles kept: the most recently seen. */
const KEPT = 20;

interface CheckpointRecord {
  /** `<battle>/<player>`. */
  id: string;
  at: number;
  seat: number;
  checkpoint: DeviceCheckpoint;
}

/** A checkpoint kept on this device, and the seat it was kept for. */
interface KeptCheckpoint {
  seat: number;
  checkpoint: DeviceCheckpoint;
}

const open = () => openDatabase(DB, 1, (db) => db.createObjectStore(STORE, { keyPath: 'id' }));

/** Whether a stored value has a checkpoint's shape (the device's storage is not trusted to hold one). */
function isCheckpoint(v: unknown): v is DeviceCheckpoint {
  if (!v || typeof v !== 'object') return false;
  const { seq, state, progress } = v as Partial<DeviceCheckpoint>;
  return (
    Number.isInteger(seq) &&
    !!state &&
    typeof state === 'object' &&
    Array.isArray(state.units) &&
    Array.isArray(state.tiles) &&
    !!progress &&
    typeof progress === 'object' &&
    Number.isInteger(progress.army) &&
    Number.isInteger(progress.day) &&
    Array.isArray(progress.out) &&
    Array.isArray(progress.forced)
  );
}

const keyOf = (match: string, user: string) => `${match}/${user}`;

/** The battle's checkpoint kept on this device for the player, or null (none, unreadable, or storage unavailable). */
export async function keptCheckpoint(match: string, user: string): Promise<KeptCheckpoint | null> {
  try {
    const rec = await transactOn<Partial<CheckpointRecord> | undefined>(open, [STORE], 'readonly', (tx) => tx.objectStore(STORE).get(keyOf(match, user)));
    const seat = rec?.seat;
    return typeof seat === 'number' && Number.isInteger(seat) && isCheckpoint(rec?.checkpoint) ? { seat, checkpoint: rec.checkpoint } : null;
  } catch {
    return null;
  }
}

/** Keeps the battle's checkpoint for the player's seat, forgetting the least recently seen battles beyond `KEPT`. */
export async function keepCheckpoint(match: string, user: string, seat: number, checkpoint: DeviceCheckpoint): Promise<void> {
  try {
    await transactOn(open, [STORE], 'readwrite', (tx) => {
      const store = tx.objectStore(STORE);
      store.put({ id: keyOf(match, user), at: Date.now(), seat, checkpoint } satisfies CheckpointRecord);
      const all = store.getAll();
      all.onsuccess = () => {
        const old = (all.result as CheckpointRecord[]).sort((a, b) => b.at - a.at).slice(KEPT);
        for (const r of old) store.delete(r.id);
      };
    });
  } catch {
    // Not kept: the battle replays its whole log next time.
  }
}
