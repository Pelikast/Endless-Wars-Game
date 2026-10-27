import type { MapDef } from '@awm/engine';

/** A map made in the editor, kept on this device (IndexedDB). */
export interface SavedMap {
  id: string;
  map: MapDef;
  /** Milliseconds since 1970. */
  updated: number;
}

const DB = 'awm-maps';
const STORE = 'maps';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => {
          db.close();
          resolve(req.result as T);
        };
        tx.onerror = tx.onabort = () => {
          db.close();
          reject(tx.error);
        };
      }),
  );
}

export const newMapId = () => `m${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

/** Newest first; empty when storage is unavailable. */
export async function listMaps(): Promise<SavedMap[]> {
  try {
    const all = await run<SavedMap[]>('readonly', (s) => s.getAll());
    return all.sort((a, b) => b.updated - a.updated);
  } catch {
    return [];
  }
}

export function putMap(id: string, map: MapDef): Promise<void> {
  return run<unknown>('readwrite', (s) => s.put({ id, map: structuredClone(map), updated: Date.now() } satisfies SavedMap)).then(() => {});
}

export function deleteMap(id: string): Promise<void> {
  return run<unknown>('readwrite', (s) => s.delete(id)).then(() => {});
}
