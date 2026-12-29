import type { BugFixes } from './bug-fixes.js';
import type { CoDef, PowerState } from './co.js';
import type { MapDialogue } from './dialogue.js';
import type { PlayerIndex, TerrainId, UnitTypeId, Weather, Landscape } from './ids.js';
import { PROPERTY_TERRAINS } from './ids.js';
import type { RulesetChoice } from './rules.js';
import type { RngState } from './rng.js';
import type { MapEvent, Objective } from './objectives.js';
import type { MapStructure, StructureState } from './structures.js';
import type { SatelliteDef, SatelliteState } from './satellite.js';
import type { GbaAiMemo, GbaAiProfile, GbaAiService, GbaDeadRide, GbaRide, GbaUnitAi } from './gbaai.js';
import type { MapGuide } from './guide.js';
import type { LuckLock } from './luck.js';
import type { WeatherChances } from './weather.js';
import type { ScriptedTurn } from './scripted.js';

/** A tile as stored in a map. `owner` is set only on properties; null = neutral. */
export interface MapTile {
  terrain: TerrainId;
  owner?: PlayerIndex | null;
}

/**
 * Dual Strike's computer-player settings of a unit placed by its map
 * (Map_PlacePredeployedUnits): the standing order (MapUnit.aiOrder, 0-10),
 * the tile orders 8-10 head for (aiTarget) and MapUnit.unk_0c_4, which makes
 * the unit search ten times its move rather than four. No rule reads them;
 * when one is absent the computer player draws it as for a unit it bought.
 */
export interface UnitAi {
  aiOrder?: number;
  aiTarget?: { x: number; y: number };
  aiRoamsFar?: boolean;
}

/** Standing orders 0-10 (docs/research/ds-ai/turn.md § 4.1); 8-10 head for `aiTarget`. */
export const AI_ORDER_COUNT = 11;
export const aiOrderHasTarget = (order: number | undefined) => order !== undefined && order >= 8 && order <= 10;
/** Dual Strike's profile sets (data_02161b8c); 0 plays set 1, as AiProfile_BuildForPlayer does. */
export const AI_PROFILE_SET_COUNT = 42;

export interface MapUnitPlacement extends UnitAi, GbaUnitAi {
  type: UnitTypeId;
  owner: PlayerIndex;
  x: number;
  y: number;
  /** Internal HP, default 100. */
  hp?: number;
  /** Units loaded in this transport at the start (same owner and tile, one level deep). */
  cargo?: MapCargo[];
}

export interface MapCargo extends UnitAi, GbaUnitAi {
  type: UnitTypeId;
  hp?: number;
}

/** What the editor saves and the server shares. Contains no game assets. */
export interface MapDef {
  formatVersion: 1;
  name: string;
  width: number;
  height: number;
  /** Row-major, width * height tiles. */
  tiles: MapTile[];
  units: MapUnitPlacement[];
  /** Black Hole's map objects (cannons, laser, volcano...). Their tiles are `structure` terrain. */
  structures?: MapStructure[];
  /**
   * `tagCo`: Dual Strike tag partner (back CO), e.g. "awds:eagle". `powerLocked`: the CO Power Meter never
   * fills, so the power never comes (AW1 Enigma's setup script sets Sturm's to -1, 0x0803804C, and 0x0801BF3C
   * adds nothing below 0; AW1 Field Training keeps CO powers off for every army).
   * `gbaAiProfile`: AW1 / AW2 maps read from a ROM, the computer's profile for this army's CO (gbaai.ts).
   */
  players: { army: string; team?: number; funds?: number; co?: string; tagCo?: string; ai?: boolean; powerLocked?: boolean; gbaAiProfile?: GbaAiProfile }[];
  rules: RulesetChoice;
  fog?: boolean;
  weather?: Weather;
  /** Battle screen backgrounds; normal when absent. */
  landscape?: Landscape;
  startingFunds?: number;
  fundsPerProperty?: number;
  /** Victory by day limit, property count... (HQ capture and rout always count). */
  dayLimit?: number;
  captureLimit?: number;
  /** Mission objectives (see objectives.ts); rout (unless `noRout`) and HQ capture always count too. */
  objectives?: Objective[];
  /** No army loses by having no unit left (AW1 setup script op 0x20, bit 0 clear: map 156). */
  noRout?: true;
  /** Scripted reinforcements, factory production, funds. */
  events?: MapEvent[];
  /** Mission dialogue (presentation only, see dialogue.ts). */
  dialogues?: MapDialogue[];
  /** Dual Strike's AI profile set (MapHeader.unk_41, 0-41): threat limits, order weights and purchase settings of the computer player; set 1 when absent. */
  aiProfileSet?: number;
  /** The computer never strikes pipe seams here (DS MapHeader.unk_42 bit 0, func_0209dec0: the campaign maps; AW2: bit 0 of the map entry's byte +0x28, 0x08058850). */
  aiSparesSeams?: boolean;
  /** Turns the mission's script plays for an army (scripted.ts): the computer plays them as written. */
  scriptedTurns?: ScriptedTurn[];
  /** The mission script's luck lock (luck.ts): from this moment on, battles are fought without luck. A rule, unlike the dialogue. */
  luckLock?: LuckLock;
  /** The map plays the game's random weather (weather.ts): AW1's three "Captain Drake!" missions, the editor's "Random". */
  randomWeather?: boolean;
  /** AW1 Field Training's step-by-step guidance (guide.ts), read from the player's ROM: presentation only, kept on the device. */
  guide?: MapGuide;
  /** Dual Strike's battle satellite (satellite.ts: the Black Onyx of Crystal Calamity). */
  satellite?: SatelliteDef;
}

/** `aiMode`: the map's GBA AI mode (MapUnitPlacement.aiMode), copied at placement; absent: rolled by the computer (gbaai.ts). */
export interface Unit extends UnitAi, GbaUnitAi {
  id: number;
  type: UnitTypeId;
  owner: PlayerIndex;
  x: number;
  y: number;
  hp: number;
  fuel: number;
  ammo: number;
  /** Already acted this turn. */
  done: boolean;
  dived: boolean;
  /** Capture points already taken off the tile it stands on. */
  capture: number;
  /** Ids of carried units (they have x/y of the transport). */
  cargo: number[];
  carriedBy: number | null;
  /** Hit by Ex Machina: skips its next turn. */
  paralysed: boolean;
  /** The GBA AI's service state, stepped as its computer army's turn starts (gbaai.ts `stepGbaServiceStates`); absent: none. */
  aiService?: GbaAiService;
  /** AW1 rules: the unit's place in its army's unit table (slots.ts); absent in other games and in older saves. */
  slot?: number;
  /** The transport the AW1 computer's unit asks for (`GbaRide`), kept across turns; absent: none. */
  aiRide?: GbaRide;
  /** AW1 computer: the places it counts as taken on this transport (unit aiReservedPlaces), which its routines test instead of the cargo; absent: the cargo's count. */
  aiReserved?: number;
  /** AW1: loaded by the map, so its flag byte reads exactly UNIT_FLAG_CARRIED; a unit loaded in play reads 0x0B, which the computer's `!= 8` tests let through. */
  mapCargo?: true;
}

export interface Player {
  index: PlayerIndex;
  army: string;
  team: number;
  funds: number;
  co: CoDef | null;
  /** Power meter in charge units (see powers.ts). */
  charge: number;
  powerState: PowerState;
  powerUses: number;
  /** Firepower / defense set by the active power's calcBonus (PowerDefaultBonus: 10 / 10, AW2 0 / 10). */
  powerFirepower: number;
  powerDefense: number;
  ai: boolean;
  defeated: boolean;
  /** Dual Strike tag partner: the back CO, with its own meter and power uses. */
  tag: TagPartner | null;
  /** Which half of a tag power runs (Player.tagPowerHalf); null: none. */
  tagHalf: 'front' | 'back' | null;
  /** The map's GBA AI profile of this army (MapDef.players[i].gbaAiProfile, gbaai.ts); no rule reads it. */
  gbaAiProfile?: GbaAiProfile;
  /** The AW1 computer's memory of the turn it is playing (gbaai.ts `GbaAiMemo`); absent outside its turn. */
  gbaAiMemory?: GbaAiMemo;
  /** Transport requests left in the slots of the army's dead units (slots.ts). */
  gbaDeadRides?: GbaDeadRide[];
}

export interface TagPartner {
  co: CoDef;
  charge: number;
  powerUses: number;
}

export interface TileState {
  terrain: TerrainId;
  owner: PlayerIndex | null;
  /** Remaining capture points on a property (20 when untouched). */
  capturePoints: number;
  /** Destructible tile HP (pipe seam). */
  hp: number;
}

export interface GameState {
  width: number;
  height: number;
  tiles: TileState[];
  units: Unit[];
  nextUnitId: number;
  structures: StructureState[];
  players: Player[];
  current: PlayerIndex;
  day: number;
  weather: Weather;
  /** Weather forced by a power: back to `defaultWeather` when it runs out. */
  weatherDaysLeft: number;
  defaultWeather: Weather;
  fog: boolean;
  rng: RngState;
  fundsPerProperty: number;
  dayLimit: number | null;
  captureLimit: number | null;
  winnerTeam: number | null;
  objectives: Objective[];
  events: MapEvent[];
  /** Per objective: id of the unit a `protectUnit` objective guards (null otherwise). */
  objectiveUnits: (number | null)[];
  /** Per objective: ids of the units a `protectGroup` objective guards (null otherwise); absent: the map has no group. */
  objectiveGroups?: (number[] | null)[];
  /** MapDef.noRout; absent: an army without units is out. */
  noRout?: true;
  /** Running stats used by leaderboards. */
  stats: { unitsLost: number[]; unitsBuilt: number[]; damageDealt: number[] };
  /** The map's AI profile set (MapDef.aiProfileSet); no rule reads it. */
  aiProfileSet?: number;
  /** MapDef.aiSparesSeams; no rule reads it. */
  aiSparesSeams?: boolean;
  /** MapDef.scriptedTurns: the computer plays these as written (packages/ai); no rule reads them. */
  scriptedTurns?: ScriptedTurn[];
  /** MapDef.luckLock: when the lock engages (luck.ts). */
  luckLock?: LuckLock;
  /** MapDef.randomWeather, with the chances computed once at the start (weather.ts); absent: no random weather, no draw. */
  randomWeather?: WeatherChances;
  /** The lock has engaged (luck.ts): battles are fought without luck. Set once, never cleared during a game. */
  luckLocked?: boolean;
  /**
   * The computer player's revision this game plays (`AI_REVISION` of packages/ai): set for ranked
   * games, which the server replays with the revision recorded when the game started; absent: the
   * latest. No rule reads it.
   */
  aiRevision?: number;
  /**
   * The player switched the mission's luck lock off (luck.ts), an advanced option of a free game: such a
   * game is on no leaderboard, and a ranked replay drops the field. Absent or false: the lock as the
   * mission's script has it.
   */
  luckLockOff?: boolean;
  /**
   * The bugs of the original games the player asked to have fixed, each on its own (bug-fixes.ts, read
   * with `fixesBug`): the computer then plays the GBA AI without them (packages/ai), and the engine keeps
   * the guard of a unit that AW1's join would silently drop (objectives.ts `joinGuards`). The luck lock is
   * a rule, not a bug: untouched (games saved before 0.3.6 with the fixes had it lifted, and have it from
   * now on; nothing stored is migrated). Absent: the original with its bugs. A ranked game with any fix
   * counts on the "bugs fixed" leaderboard.
   */
  fixBugs?: BugFixes;
  /** The map's battle satellite (satellite.ts); absent: none. */
  satellite?: SatelliteState;
  /** The real-time limit no longer counts (Dual Strike's op 90 limit cleared by op 91: the satellite fell). */
  timeLimitCleared?: boolean;
}

export function tileIndex(s: { width: number }, x: number, y: number): number {
  return y * s.width + x;
}

export function inBounds(s: { width: number; height: number }, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < s.width && y < s.height;
}

/** The tile at (x, y); callers pass a position already known to be on the map (a unit's, a checked target). */
export function tileAt<T extends MapTile>(s: { width: number; tiles: T[] }, x: number, y: number): T {
  const t = s.tiles[tileIndex(s, x, y)];
  if (!t) throw new RangeError(`tile ${x},${y} is off the map`);
  return t;
}

/** The player in seat `index`; callers pass a seat of this game (`current`, a unit's or a property's owner). */
export function playerAt(s: { players: Player[] }, index: PlayerIndex): Player {
  const p = s.players[index];
  if (!p) throw new RangeError(`no player ${index}`);
  return p;
}

/** The unit standing on (x, y), not counting carried units. */
export function unitAt(s: GameState, x: number, y: number): Unit | undefined {
  return s.units.find((u) => u.x === x && u.y === y && u.carriedBy === null);
}

export function unitById(s: GameState, id: number): Unit | undefined {
  return s.units.find((u) => u.id === id);
}

export function isProperty(t: TerrainId): boolean {
  return PROPERTY_TERRAINS.has(t);
}
