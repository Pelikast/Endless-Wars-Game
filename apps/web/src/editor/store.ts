import type { MapDef } from '@awm/engine';
import { openDatabase, transactOn } from '../idb.js';

/** A map made in the editor, kept on this device (IndexedDB). */
export interface SavedMap {
  id: string;
  map: MapDef;
  /** Milliseconds since 1970. */
  updated: number;
}

const DB = 'awm-maps';
const STORE = 'maps';

const open = () =>
  openDatabase(DB, 1, (db) => {
    if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
  });

/** Runs one request on the maps store in its own transaction; the connection is closed whatever happens. */
const run = <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> =>
  transactOn(open, [STORE], mode, (tx) => fn(tx.objectStore(STORE)));

export const newMapId = () => `m${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

/** Newest first; empty when storage is unavailable. */
export async function listMaps(): Promise<SavedMap[]> {
  try {
    const all: SavedMap[] = (await run('readonly', (s) => s.getAll())) ?? [];
    return all.sort((a, b) => b.updated - a.updated);
  } catch {
    return [];
  }
}

/** Saves the map as it is now: the copy is taken at the call, not when the database opens (the editor keeps changing it). */
export function putMap(id: string, map: MapDef): Promise<void> {
  let record: SavedMap;
  try {
    record = { id, map: structuredClone(map), updated: Date.now() };
  } catch (e) {
    return Promise.reject(e);
  }
  return run('readwrite', (s) => s.put(record)).then(() => {});
}

export function deleteMap(id: string): Promise<void> {
  return run('readwrite', (s) => s.delete(id)).then(() => {});
}
