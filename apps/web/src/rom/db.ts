/**
 * The device's ROM database (IndexedDB `awm-rom`), shared by `files.ts` (the
 * ROM copies) and `store.ts` (what was extracted from them).
 */
import { openDatabase, transactOn } from '../idb.js';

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

const open = () => openDatabase(DB, VERSION, upgrade);

/** Runs one transaction on the ROM database (`transactOn`): the result of the request `run` returns. */
export function transact<T>(stores: string[], mode: IDBTransactionMode, run: (tx: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> {
  return transactOn(open, stores, mode, run);
}
