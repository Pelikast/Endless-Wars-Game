import { isRankedGroup, type GameId, type MapDef, type RankedGroup, type RankRule } from '@awm/engine';

/** Special structures of the campaigns, as the readers name them (`structures.ts` turns those the engine plays into map structures). */
const STRUCTURE_KINDS = [
  'minicannon',
  'laser',
  'blackCannon',
  'volcano',
  'factory',
  'deathray',
  'blackCrystal',
  'blackObelisk',
  'grandBolt',
] as const;
export type StructureKind = (typeof STRUCTURE_KINDS)[number];

export interface MissionStructure {
  kind: StructureKind;
  /** Tile the game draws the structure from (its "core" cell). */
  x: number;
  y: number;
  /** Facing of minicannons and Black Cannons (0..3 in game order), when the game has one. */
  dir?: number;
}

/**
 * What the original mission does that the engine cannot reproduce yet.
 * The client shows each one as a warning before the game.
 */
export type MissionIssue =
  | { type: 'structures'; kinds: StructureKind[] }
  /** The mission has a day counter (win before / hold until); only the number is known. */
  | { type: 'dayLimit'; days: number }
  /** Events run by the mission script (reinforcements, objectives) are not reproduced. */
  | { type: 'scripted' }
  /** `count` win or loss conditions of the mission script are not reproduced. */
  | { type: 'objectiveUnread'; count: number }
  /** The unit list of this difficulty is deployed by the script; another list stands in. */
  | { type: 'unitsApprox' }
  /** Starting weather is set by the script and not read yet. */
  | { type: 'weatherUnknown' }
  /** Dual Strike battle on two maps: this is one of them, played here on its own. */
  | { type: 'twoFronts'; second: boolean }
  /** Units placed inside transports that found no transport on their tile (left out). */
  | { type: 'cargo'; count: number }
  /** Dual Strike: the enemy wins when a real-time clock of `minutes` runs out (not reproduced). */
  | { type: 'timeLimit'; minutes: number }
  /** The script does other things that change the game (units spawned, a volcano stopped, weather on a condition...). */
  | { type: 'scriptEffects' }
  /** An enemy army has neither units nor HQ/lab: only the mission's own objective could end the game. */
  | { type: 'objectiveMissing' }
  /**
   * `count` dialogue scenes of the mission's scripts that the readers could not place at a moment of the
   * game (never shown). The scenes answering a command Endless Wars does not have (Dual Strike's Delete
   * and Send) are left out on purpose and not counted.
   */
  | { type: 'scenesUnplaced'; count: number };

/** `design`: a map the player made in the game's Design Room, read from a save file. */
export type MissionGroup = RankedGroup | 'versus' | 'design';

export interface RomMission {
  /** Stable id: `<game>:<table index>[:hard]`. */
  id: string;
  game: GameId;
  group: MissionGroup;
  /** Army of the player's chapter (AW2 campaign), e.g. 'orangeStar'. */
  chapter?: string;
  /** Index in the game's map table (keeps the campaign order). */
  index: number;
  /** Name as the ROM spells it. */
  name: string;
  hard: boolean;
  map: MapDef;
  /** Player slots (0-based) whose CO is picked by the player in the original game. */
  coChoice: number[];
  /**
   * The COs the original's CO screen starts on, by player slot, where its map table names none (null: the map's).
   * Outside `map`, whose COs a mission's leaderboard fingerprints.
   */
  startCos?: (string | null)[];
  /** Other player slots (0-based) the player commands in the original game (AW1 The Final Battle!, the allies of the AW2 and DS campaigns). */
  humans?: number[];
  /** Tag partner CO per player slot (Dual Strike), engine format; null: none. */
  tagCos?: (string | null)[];
  structures: MissionStructure[];
  issues: MissionIssue[];
  /** False when the engine cannot finish this mission yet (see `objectiveMissing`). */
  playable: boolean;
  /** How the game ranks a victory (campaign, training, War Room); absent: no rank. */
  rank?: RankRule;
  /** `ROM_READER_VERSION` of the reader that extracted it. */
  reader?: number;
}

/** A mission's `rank` field: only for the groups the games rank, and with a par day. */
export function withRank(g: MissionGroup, par: number, extra: Omit<RankRule, 'par'> = {}): Pick<RomMission, 'rank'> {
  return isRankedGroup(g) && par > 0 ? { rank: { par, ...extra } } : {};
}

/** The issue naming a mission's unplaced scenes, when there are any. */
export const scenesIssues = (count: number): MissionIssue[] => (count > 0 ? [{ type: 'scenesUnplaced', count }] : []);

/**
 * Version of what the readers extract. Missions kept from an older version
 * are dropped so that the player loads the ROM again.
 */
export const ROM_READER_VERSION = 33;

/** Languages the games' texts (mission names, dialogues) come in; the North American ROMs hold English only. */
export const ROM_LANGUAGES = ['en', 'fr', 'de', 'es', 'it'] as const;
export type RomLanguage = (typeof ROM_LANGUAGES)[number];

/** What a caller can ask of `readRom` beyond the bytes. */
export interface ReadOptions {
  /** The language to read the texts in; when the ROM does not hold it: English, else its first language (`chooseLanguage`). */
  language?: RomLanguage;
}

export interface RomInfo {
  game: GameId;
  /** Header title and game code, e.g. "ADVANCEWARS2" / "AW2E". */
  title: string;
  code: string;
  /** Languages this ROM holds (never empty). */
  languages: RomLanguage[];
  /** The one the texts of `missions` and of the kits were read in (one of `languages`). */
  language: RomLanguage;
  missions: RomMission[];
  /** What reading this game's save files needs from the ROM (kept on the device with the missions). */
  kit?: SaveKit;
  /** Map graphics (terrain, buildings, units) for the client's ROM theme, when this game's are understood. */
  art?: import('./art.js').ArtKit;
  /** Music (Dual Strike: the sound archive; AW1/AW2: the bytes of the songs used) and each CO's theme. */
  sound?: import('./sound.js').SoundKit;
  /** Dual Strike: the battle screen's unit sprites, palettes and sounds. */
  battle?: import('./battle.js').BattleKit;
  /** What the title screen and the menus borrow from this ROM (Dual Strike: the menu wallpaper). */
  ui?: import('./ui.js').UiKit;
}

/**
 * The ROM's tile id -> terrain byte table (512 bytes on GBA, `/bmap/003` on DS):
 * save files store maps as tile ids, like the ROM's maps.
 */
export interface SaveKit {
  game: GameId;
  tiles: Uint8Array;
}

export type RomErrorCode = 'unknown' | 'unsupported' | 'tablesNotFound' | 'notSave' | 'needRom';

export class RomError extends Error {
  constructor(
    readonly code: RomErrorCode,
    message: string,
  ) {
    super(message);
  }
}
