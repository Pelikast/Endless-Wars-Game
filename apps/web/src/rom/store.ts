import { ROM_READER_VERSION, type RomMission } from '@awm/rom';

/**
 * Missions extracted from the player's ROMs, kept on this device only
 * (IndexedDB). The ROM itself is never stored nor sent anywhere.
 */
const DB = 'awm-rom';
const STORE = 'missions';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

/** Replaces the stored missions of the games in `missions`. */
export async function saveMissions(missions: RomMission[]): Promise<void> {
  const db = await open();
  const games = new Set(missions.map((m) => m.game));
  const old = await loadMissions();
  const tx = db.transaction(STORE, 'readwrite');
  const store = tx.objectStore(STORE);
  for (const m of old) if (games.has(m.game)) store.delete(m.id);
  for (const m of missions) store.put(m);
  await done(tx);
  db.close();
}

export async function loadMissions(): Promise<RomMission[]> {
  try {
    const db = await open();
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
    const list = await new Promise<RomMission[]>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result as RomMission[]);
      req.onerror = () => reject(req.error);
    });
    db.close();
    // Missions read by an older reader may be wrong: the player loads the ROM again.
    return list.filter((m) => m.reader === ROM_READER_VERSION);
  } catch {
    // Private browsing or storage blocked: nothing kept.
    return [];
  }
}

export async function clearMissions(): Promise<void> {
  const db = await open();
  const tx = db.transaction(STORE, 'readwrite');
  tx.objectStore(STORE).clear();
  await done(tx);
  db.close();
}
