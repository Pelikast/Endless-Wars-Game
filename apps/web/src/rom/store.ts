import { ART_VERSION, BATTLE_VERSION, ROM_READER_VERSION, SOUND_VERSION, UI_VERSION, type ArtKit, type BattleKit, type RomMission, type SaveKit, type SoundKit, type UiKit } from '@awm/rom';
import type { GameId } from '@awm/engine';
import { ROM_DB_VERSION, setRomDbOpener, upgradeRomDb } from './files.js';

/**
 * Missions extracted from the player's ROMs, kept on this device only
 * (IndexedDB), with the maps read from their save files and, per game, the
 * ROM's tile table that reading a save needs (`SaveKit`). The ROM itself is
 * never stored nor sent anywhere. The map graphics read from a ROM (`ArtKit`)
 * and its music (`SoundKit`) are kept here too.
 */
const DB = 'awm-rom';
const STORE = 'missions';
const KITS = 'kits';
const ART = 'art';
const SOUND = 'sound';
/** The Dual Strike battle screen (`BattleKit`), under the key 'awds'. */
const BATTLE = 'battle';
/** What the title screen and the menus borrow from each ROM (`UiKit`). */
const UI = 'ui';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, ROM_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      upgradeRomDb(db);
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(KITS)) db.createObjectStore(KITS, { keyPath: 'game' });
      if (!db.objectStoreNames.contains(ART)) db.createObjectStore(ART, { keyPath: 'game' });
      if (!db.objectStoreNames.contains(SOUND)) db.createObjectStore(SOUND, { keyPath: 'game' });
      if (!db.objectStoreNames.contains(BATTLE)) db.createObjectStore(BATTLE);
      if (!db.objectStoreNames.contains(UI)) db.createObjectStore(UI, { keyPath: 'game' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

setRomDbOpener(open);

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

/** Where a mission comes from: a ROM's tables, or a save file's design maps. */
export const missionSource = (m: RomMission) => `${m.game}:${m.group === 'design' ? 'save' : 'rom'}`;

/**
 * Replaces the stored missions of the same games and source as `missions`
 * (loading a ROM keeps the design maps of that game, and the reverse).
 * `sources` also clears sources that `missions` has nothing for (a save without maps).
 */
export async function saveMissions(missions: RomMission[], kit?: SaveKit, sources: string[] = []): Promise<void> {
  const db = await open();
  const replace = new Set([...missions.map(missionSource), ...sources]);
  const old = await loadMissions();
  const tx = db.transaction([STORE, KITS], 'readwrite');
  const store = tx.objectStore(STORE);
  for (const m of old) if (replace.has(missionSource(m))) store.delete(m.id);
  for (const m of missions) store.put(m);
  if (kit) tx.objectStore(KITS).put(kit);
  await done(tx);
  db.close();
}

export async function loadKits(): Promise<SaveKit[]> {
  try {
    const db = await open();
    const req = db.transaction(KITS, 'readonly').objectStore(KITS).getAll();
    const list = await new Promise<SaveKit[]>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result as SaveKit[]);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return list;
  } catch {
    return [];
  }
}

export async function saveArt(kit: ArtKit): Promise<void> {
  const db = await open();
  const tx = db.transaction(ART, 'readwrite');
  tx.objectStore(ART).put(kit);
  await done(tx);
  db.close();
}

/** Graphics kits of the ROMs loaded on this device (those of an older reader are left out). */
export async function loadArt(): Promise<ArtKit[]> {
  try {
    const db = await open();
    const req = db.transaction(ART, 'readonly').objectStore(ART).getAll();
    const list = await new Promise<ArtKit[]>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result as ArtKit[]);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return list.filter((k) => k.version === ART_VERSION);
  } catch {
    return [];
  }
}

export async function saveSound(kit: SoundKit): Promise<void> {
  const db = await open();
  const tx = db.transaction(SOUND, 'readwrite');
  tx.objectStore(SOUND).put(kit);
  await done(tx);
  db.close();
}

/** The music kits of the ROMs loaded on this device (one per game). */
export async function loadSounds(): Promise<SoundKit[]> {
  try {
    const db = await open();
    const req = db.transaction(SOUND, 'readonly').objectStore(SOUND).getAll();
    const list = await new Promise<SoundKit[]>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result as SoundKit[]);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return list.filter((k) => k.version === SOUND_VERSION);
  } catch {
    return [];
  }
}

export async function saveBattle(kit: BattleKit): Promise<void> {
  const db = await open();
  const tx = db.transaction(BATTLE, 'readwrite');
  tx.objectStore(BATTLE).put(kit, 'awds');
  await done(tx);
  db.close();
}

/** The battle screen kit of the Dual Strike ROM, if one was loaded on this device. */
export async function loadBattle(): Promise<BattleKit | null> {
  try {
    const db = await open();
    const req = db.transaction(BATTLE, 'readonly').objectStore(BATTLE).get('awds');
    const kit = await new Promise<BattleKit | undefined>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result as BattleKit | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return kit?.version === BATTLE_VERSION ? kit : null;
  } catch {
    return null;
  }
}

export async function saveUi(kit: UiKit): Promise<void> {
  const db = await open();
  const tx = db.transaction(UI, 'readwrite');
  tx.objectStore(UI).put(kit);
  await done(tx);
  db.close();
}

/** The title and menu kit of a game's ROM, if it was read by the current reader. */
export async function loadUi(game: GameId): Promise<UiKit | null> {
  try {
    const db = await open();
    const req = db.transaction(UI, 'readonly').objectStore(UI).get(game);
    const kit = await new Promise<UiKit | undefined>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result as UiKit | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return kit?.version === UI_VERSION ? kit : null;
  } catch {
    return null;
  }
}

export async function loadMissions(all = false): Promise<RomMission[]> {
  try {
    const db = await open();
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
    const list = await new Promise<RomMission[]>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result as RomMission[]);
      req.onerror = () => reject(req.error);
    });
    db.close();
    // Missions read by an older reader may be wrong: the player loads the ROM again.
    return all ? list : list.filter((m) => m.reader === ROM_READER_VERSION);
  } catch {
    // Private browsing or storage blocked: nothing kept.
    return [];
  }
}

export async function clearMissions(): Promise<void> {
  const db = await open();
  const tx = db.transaction([STORE, KITS, ART, SOUND, BATTLE, UI], 'readwrite');
  tx.objectStore(STORE).clear();
  tx.objectStore(KITS).clear();
  tx.objectStore(ART).clear();
  tx.objectStore(SOUND).clear();
  tx.objectStore(BATTLE).clear();
  tx.objectStore(UI).clear();
  await done(tx);
  db.close();
}

/** Clears what was extracted from one game's ROM (its save maps too). */
export async function clearGame(game: GameId): Promise<void> {
  const old = await loadMissions(true);
  const db = await open();
  const tx = db.transaction([STORE, KITS, ART, SOUND, BATTLE, UI], 'readwrite');
  for (const m of old) if (m.game === game) tx.objectStore(STORE).delete(m.id);
  tx.objectStore(KITS).delete(game);
  tx.objectStore(ART).delete(game);
  tx.objectStore(UI).delete(game);
  tx.objectStore(SOUND).delete(game);
  if (game === 'awds') tx.objectStore(BATTLE).delete('awds');
  await done(tx);
  db.close();
}

/**
 * Games something was extracted from on this device, whatever the reader's
 * version (players from before the ROMs were kept have kits but no ROM file).
 */
export async function extractedGames(): Promise<GameId[]> {
  try {
    const db = await open();
    const keys = (store: string) =>
      new Promise<IDBValidKey[]>((resolve, reject) => {
        const req = db.transaction(store, 'readonly').objectStore(store).getAllKeys();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    const games = new Set<string>();
    for (const store of [KITS, ART, SOUND]) for (const k of await keys(store)) games.add(String(k));
    if ((await keys(BATTLE)).length) games.add('awds');
    for (const id of await keys(STORE)) games.add(String(id).split(':')[0]!);
    db.close();
    return [...games].filter((g): g is GameId => g === 'aw1' || g === 'aw2' || g === 'awds');
  } catch {
    return [];
  }
}
