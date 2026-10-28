import { ART_VERSION, BATTLE_VERSION, ROM_READER_VERSION, SOUND_VERSION, UI_VERSION, type ArtKit, type BattleKit, type RomMission, type SaveKit, type SoundKit, type UiKit } from '@awm/rom';
import type { GameId } from '@awm/engine';
import { ART, BATTLE, KITS, MISSIONS, SOUND, transact, UI } from './db.js';

/**
 * Missions extracted from the player's ROMs, kept on this device only
 * (IndexedDB), with the maps read from their save files and, per game, the
 * ROM's tile table that reading a save needs (`SaveKit`). The map graphics
 * (`ArtKit`), music (`SoundKit`), battle screen (`BattleKit`) and title and
 * menu pictures (`UiKit`) read from a ROM are kept here too. Nothing is ever
 * sent anywhere.
 */

/** Where a mission comes from: a ROM's tables, or a save file's design maps. */
const missionSource = (m: RomMission) => `${m.game}:${m.group === 'design' ? 'save' : 'rom'}`;

/** Every record of a store; empty when storage is blocked (private browsing). */
async function readAll<T>(store: string): Promise<T[]> {
  try {
    return ((await transact<unknown[]>([store], 'readonly', (tx) => tx.objectStore(store).getAll())) ?? []) as T[];
  } catch {
    return [];
  }
}

/** One record of a store, or null (also when storage is blocked). */
async function readOne<T>(store: string, key: IDBValidKey): Promise<T | null> {
  try {
    return ((await transact<unknown>([store], 'readonly', (tx) => tx.objectStore(store).get(key))) as T | undefined) ?? null;
  } catch {
    return null;
  }
}

/**
 * Replaces the stored missions of the same games and source as `missions`
 * (loading a ROM keeps the design maps of that game, and the reverse).
 * `sources` also clears sources that `missions` has nothing for (a save without maps).
 */
export async function saveMissions(missions: RomMission[], kit?: SaveKit, sources: string[] = []): Promise<void> {
  const replace = new Set([...missions.map(missionSource), ...sources]);
  const old = await loadMissions();
  await transact([MISSIONS, KITS], 'readwrite', (tx) => {
    const store = tx.objectStore(MISSIONS);
    for (const m of old) if (replace.has(missionSource(m))) store.delete(m.id);
    for (const m of missions) store.put(m);
    if (kit) tx.objectStore(KITS).put(kit);
  });
}

export const loadKits = () => readAll<SaveKit>(KITS);

export async function saveArt(kit: ArtKit): Promise<void> {
  await transact([ART], 'readwrite', (tx) => void tx.objectStore(ART).put(kit));
}

/** Graphics kits of the ROMs loaded on this device (those of an older reader are left out). */
export async function loadArt(): Promise<ArtKit[]> {
  return (await readAll<ArtKit>(ART)).filter((k) => k.version === ART_VERSION);
}

export async function saveSound(kit: SoundKit): Promise<void> {
  await transact([SOUND], 'readwrite', (tx) => void tx.objectStore(SOUND).put(kit));
}

/** The music kits of the ROMs loaded on this device (one per game). */
export async function loadSounds(): Promise<SoundKit[]> {
  return (await readAll<SoundKit>(SOUND)).filter((k) => k.version === SOUND_VERSION);
}

export async function saveBattle(kit: BattleKit): Promise<void> {
  await transact([BATTLE], 'readwrite', (tx) => void tx.objectStore(BATTLE).put(kit, 'awds'));
}

/** The battle screen kit of the Dual Strike ROM, if one was loaded on this device. */
export async function loadBattle(): Promise<BattleKit | null> {
  const kit = await readOne<BattleKit>(BATTLE, 'awds');
  return kit?.version === BATTLE_VERSION ? kit : null;
}

export async function saveUi(kit: UiKit): Promise<void> {
  await transact([UI], 'readwrite', (tx) => void tx.objectStore(UI).put(kit));
}

/** The title and menu kit of a game's ROM, if it was read by the current reader. */
export async function loadUi(game: GameId): Promise<UiKit | null> {
  const kit = await readOne<UiKit>(UI, game);
  return kit?.version === UI_VERSION ? kit : null;
}

export async function loadMissions(all = false): Promise<RomMission[]> {
  const list = await readAll<RomMission>(MISSIONS);
  // Missions read by an older reader may be wrong: the player loads the ROM again.
  return all ? list : list.filter((m) => m.reader === ROM_READER_VERSION);
}

/** Clears what was extracted from one game's ROM (its save maps too). */
export async function clearGame(game: GameId): Promise<void> {
  const old = await loadMissions(true);
  await transact([MISSIONS, KITS, ART, SOUND, BATTLE, UI], 'readwrite', (tx) => {
    for (const m of old) if (m.game === game) tx.objectStore(MISSIONS).delete(m.id);
    tx.objectStore(KITS).delete(game);
    tx.objectStore(ART).delete(game);
    tx.objectStore(UI).delete(game);
    tx.objectStore(SOUND).delete(game);
    if (game === 'awds') tx.objectStore(BATTLE).delete('awds');
  });
}

/**
 * Games something was extracted from on this device, whatever the reader's
 * version (players from before the ROMs were kept have kits but no ROM file).
 */
export async function extractedGames(): Promise<GameId[]> {
  const games = new Set<string>();
  try {
    await transact([KITS, ART, SOUND, BATTLE, MISSIONS], 'readonly', (tx) => {
      for (const store of [KITS, ART, SOUND, BATTLE, MISSIONS]) {
        const req = tx.objectStore(store).getAllKeys();
        req.onsuccess = () => {
          for (const k of req.result) {
            // Battle kits are keyed 'awds'; missions "game:…".
            games.add(store === MISSIONS ? (String(k).split(':')[0] ?? '') : String(k));
          }
        };
      }
    });
  } catch {
    return [];
  }
  return [...games].filter((g): g is GameId => g === 'aw1' || g === 'aw2' || g === 'awds');
}
