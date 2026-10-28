/**
 * The device's ROM database (IndexedDB `awm-rom`), shared by `files.ts` (the
 * ROM copies) and `store.ts` (what was extracted from them).
 */
const DB = 'awm-rom';
/** Never lowered: a browser refuses to open a database below its stored version. */
const VERSION = 7;

/** Every store, created when missing; none is ever dropped (players' data). */
export const ROMS = 'roms';
export const BYTES = 'romBytes';
export const MISSIONS = 'missions';
export const KITS = 'kits';
export const ART = 'art';
export const SOUND = 'sound';
/** The Dual Strike battle screen (`BattleKit`), under the key 'awds'. */
export const BATTLE = 'battle';
/** What the title screen and the menus borrow from each ROM (`UiKit`). */
export const UI = 'ui';

function upgrade(db: IDBDatabase): void {
  const create = (name: string, keyPath?: string) => {
    if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, keyPath ? { keyPath } : undefined);
  };
  create(ROMS, 'game');
  create(BYTES);
  create(MISSIONS, 'id');
  create(KITS, 'game');
  create(ART, 'game');
  create(SOUND, 'game');
  create(BATTLE);
  create(UI, 'game');
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => upgrade(req.result);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Runs one transaction on a fresh connection, closed afterwards whatever happens
 * (a connection left open would block the next version upgrade). Resolves with
 * the result of the request `run` returns, once the transaction has committed.
 */
export async function transact<T>(
  stores: string[],
  mode: IDBTransactionMode,
  run: (tx: IDBTransaction) => IDBRequest<T> | void,
): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      const req = run(tx);
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
