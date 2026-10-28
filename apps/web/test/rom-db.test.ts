import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { listRoms } from '../src/rom/files.js';
import { extractedGames, loadArt, loadBattle } from '../src/rom/store.js';

/** Opens `awm-rom` the way an older version of the game did: only some stores. */
function openOld(version: number, stores: [string, string?][]): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('awm-rom', version);
    req.onupgradeneeded = () => {
      for (const [name, keyPath] of stores) req.result.createObjectStore(name, keyPath ? { keyPath } : undefined);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

describe('ROM database', () => {
  it('upgrades an older database without losing what it holds, and closes every connection', async () => {
    const old = await openOld(6, [['roms', 'game'], ['romBytes'], ['missions', 'id'], ['kits', 'game']]);
    await new Promise<void>((resolve, reject) => {
      const tx = old.transaction(['roms', 'kits'], 'readwrite');
      tx.objectStore('roms').put({ game: 'aw2', name: 'AW2.gba', size: 1, title: 'T', code: 'C', addedAt: 1, where: 'idb', extracted: 'x' });
      tx.objectStore('kits').put({ game: 'aw1' });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    old.close();
    expect((await listRoms()).map((r) => r.game)).toEqual(['aw2']);
    expect(await extractedGames()).toEqual(['aw1']);
    // Stores the old version did not have now exist (empty).
    expect(await loadArt()).toEqual([]);
    expect(await loadBattle()).toBeNull();
    // No connection was left open: deleting the database is not blocked.
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase('awm-rom');
      req.onblocked = () => reject(new Error('blocked by an open connection'));
      req.onsuccess = () => resolve();
    });
  });
});
