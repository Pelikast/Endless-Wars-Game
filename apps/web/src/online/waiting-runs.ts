/**
 * Where the games waiting for their leaderboard are kept: IndexedDB (`awm-runs`), else memory for this
 * visit when the browser has none or refuses it (private browsing, full storage).
 */
import { openDatabase, transactOn } from '../idb.js';
import { byAge, placeRun, readWaitingRun, type WaitingRun } from './run-entry.js';

const DATABASE = 'awm-runs';
const STORE = 'waiting';

export interface RunStore {
  /** Every waiting game, oldest first; damaged entries are left out. */
  all(): Promise<WaitingRun[]>;
  /** Keeps a finished game, as `placeRun` decides. */
  add(run: WaitingRun): Promise<void>;
  /** Writes a game again, only while it still waits (another one may have pushed it out). */
  update(run: WaitingRun): Promise<void>;
  remove(key: string): Promise<void>;
}

const open = () => openDatabase(DATABASE, 1, (db) => void db.createObjectStore(STORE, { keyPath: 'key' }));

const transact = <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void) =>
  transactOn(open, [STORE], mode, (tx) => run(tx.objectStore(STORE)));

export function runStore(): RunStore {
  /** Entries IndexedDB did not take: they win over its copy. */
  const memory = new Map<string, WaitingRun>();

  const all = async (): Promise<WaitingRun[]> => {
    const found = new Map<string, WaitingRun>();
    try {
      for (const raw of (await transact('readonly', (s) => s.getAll())) ?? []) {
        const run = readWaitingRun(raw);
        if (run) found.set(run.key, run);
      }
    } catch {
      // No database: what this visit kept in memory is all there is.
    }
    for (const run of memory.values()) found.set(run.key, run);
    return [...found.values()].sort(byAge);
  };

  const write = async (run: WaitingRun, onlyIfKept: boolean): Promise<void> => {
    try {
      await transact('readwrite', (s) => {
        if (!onlyIfKept) return void s.put(run);
        const kept = s.count(run.key);
        kept.onsuccess = () => {
          if (kept.result) s.put(run);
        };
      });
      memory.delete(run.key);
    } catch {
      // A change to a game no longer kept anywhere must not bring it back.
      if (!onlyIfKept || (await all()).some((r) => r.key === run.key)) memory.set(run.key, run);
    }
  };

  const remove = async (key: string): Promise<void> => {
    memory.delete(key);
    try {
      await transact('readwrite', (s) => void s.delete(key));
    } catch {
      // Left on disk: the server answers that this game was already sent, and it goes then.
    }
  };

  return {
    all,
    async add(run) {
      const { add, drop } = placeRun(await all(), run);
      // The new game first: a page closed in between keeps it.
      if (add) await write(run, false);
      for (const key of drop) await remove(key);
    },
    update: (run) => (memory.has(run.key) ? Promise.resolve(void memory.set(run.key, run)) : write(run, true)),
    remove,
  };
}
