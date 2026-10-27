import type { GameId, MapDef } from '@awm/engine';

/** Special structures of the campaigns. The engine does not run them yet. */
export const STRUCTURE_KINDS = [
  'minicannon',
  'laser',
  'blackCannon',
  'volcano',
  'factory',
  'deathray',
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
  /** Events run by the mission script (reinforcements, objectives, dialogue) are not reproduced. */
  | { type: 'scripted' }
  /** The unit list of this difficulty is deployed by the script; another list stands in. */
  | { type: 'unitsApprox' }
  /** Starting weather is set by the script and not read yet. */
  | { type: 'weatherUnknown' }
  /** An enemy army has neither units nor HQ/lab: only the mission's own objective could end the game. */
  | { type: 'objectiveMissing' };

export type MissionGroup = 'campaign' | 'training' | 'warRoom' | 'versus';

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
  structures: MissionStructure[];
  issues: MissionIssue[];
  /** False when the engine cannot finish this mission yet (see `objectiveMissing`). */
  playable: boolean;
}

export interface RomInfo {
  game: GameId;
  /** Header title and game code, e.g. "ADVANCEWARS2" / "AW2E". */
  title: string;
  code: string;
  missions: RomMission[];
}

export type RomErrorCode = 'unknown' | 'unsupported' | 'tablesNotFound';

export class RomError extends Error {
  constructor(
    readonly code: RomErrorCode,
    message: string,
  ) {
    super(message);
  }
}
