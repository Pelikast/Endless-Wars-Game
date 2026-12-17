import type { MatchView } from '@awm/online';
import { openDatabase, transactOn } from '../idb.js';

/**
 * The last view of each online battle this device presented (docs/MATCHES.md § 8h): opened again
 * later, the battle starts from it and the steps the server kept since are presented one by one, so
 * the player watches the opponents' turn instead of finding the board changed. Kept in IndexedDB (a
 * view is up to ≈ 100 KB on the largest maps); a lost or unreadable one only means starting from the
 * head view, as before. Kept per battle and player: two profiles of one device hold different seats.
 */

const DB = 'awm-match-seen';
const STORE = 'views';
/** Battles kept: the most recently seen. */
const KEPT = 30;

interface SeenRecord {
  /** `<battle>/<player>`. */
  id: string;
  at: number;
  view: MatchView;
}

const open = () => openDatabase(DB, 1, (db) => db.createObjectStore(STORE, { keyPath: 'id' }));

/** Whether a stored value has a view's shape (the device's storage is not trusted to hold one). */
function isView(v: unknown): v is MatchView {
  if (!v || typeof v !== 'object') return false;
  const o = v as Partial<MatchView>;
  return Number.isInteger(o.seq) && Number.isInteger(o.seat) && !!o.state && typeof o.state === 'object' && Array.isArray(o.state.units) && Array.isArray(o.state.tiles);
}

const keyOf = (match: string, user: string) => `${match}/${user}`;

/** The battle's last view presented to the player on this device, or null (none, or storage unavailable). */
export async function seenView(match: string, user: string): Promise<MatchView | null> {
  try {
    const rec = await transactOn<SeenRecord | undefined>(open, [STORE], 'readonly', (tx) => tx.objectStore(STORE).get(keyOf(match, user)));
    return isView(rec?.view) ? rec.view : null;
  } catch {
    return null;
  }
}

/** Keeps the battle's view presented to the player, forgetting the least recently seen beyond `KEPT`. */
export async function keepSeenView(match: string, user: string, view: MatchView): Promise<void> {
  try {
    await transactOn(open, [STORE], 'readwrite', (tx) => {
      const store = tx.objectStore(STORE);
      store.put({ id: keyOf(match, user), at: Date.now(), view } satisfies SeenRecord);
      const all = store.getAll();
      all.onsuccess = () => {
        const old = (all.result as SeenRecord[]).sort((a, b) => b.at - a.at).slice(KEPT);
        for (const r of old) store.delete(r.id);
      };
    });
  } catch {
    // Not kept: the battle opens on its head view next time.
  }
}
