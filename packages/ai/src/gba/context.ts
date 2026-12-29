import {
  actingVision,
  canSeeUnit,
  fixesBug,
  isProperty,
  movePoints,
  playerAt,
  powerIndex,
  sameTeam,
  tileIndex,
  tileMoveCost,
  unitStats,
  type GameState,
  type GbaAiProfile,
  type GbaAiService,
  type GbaAiTypeRow,
  type GbaRide,
  type GbaTurnStart,
  type Ruleset,
  type TerrainId,
  type Unit,
  type UnitStats,
  type UnitTypeId,
} from '@awm/engine';
import type { LevelOptions } from '../level-options.js';
import { destinations, visibleUnitAt, type Moves, type View } from '../options.js';
import { gameSeed, turnSeed, unitStream, type DsRng } from '../ds/random.js';
import type { FloodTurn } from '../ds/range.js';
import { DEFAULT_PROFILE } from './defaults.js';
import { modeOf } from './profile.js';

/**
 * What one decision of the GBA computer player knows: the turn (the AI
 * globals of sub_0806171C's state 0, docs/research/gba-ai/turn.md) and the
 * acting unit (sub_0805D438's per-unit setup). AW2 names first, AW1
 * addresses in docs/research/gba-ai/aw1.md.
 */

export type GbaGame = 'aw1' | 'aw2';

/** gUnknown_085767D5: the property codes of the AI's lists (city, HQ, airport, port, base, silo, lab). */
export const isListed = (terrain: TerrainId) => isProperty(terrain) || terrain === 'silo';

const HELD: ReadonlySet<TerrainId> = new Set(['city', 'base', 'airport', 'port']);

/** The AI class of a unit type (unit table +0x1B): foot 1, APC / T-Copter 2, indirect 4 (Battleship too), direct 5 (air, Cruiser, Sub too), Lander 6. */
export type AiClass = 'foot' | 'transport' | 'indirect' | 'direct' | 'lander';

/** Within-turn counters the original clears at turn start or in phase 7 (escorts): AW1's are kept in its memory (memo.ts), AW2's rebuilt by the replay (turn.ts `reclaim`). */
export interface Claims {
  /** Soldiers heading for each tile (gUnknown_084995A0[i].unk03[0], sub_08058144). */
  foot: Int16Array;
  /** Mode 3 units heading for each tile, per class (unk03[1] indirect, unk03[2] direct). */
  indirect: Int16Array;
  direct: Int16Array;
  /** Escorts going to each own soldier, by unit id (gUnknown_03004730). */
  escort: Map<number, number>;
  /** This decision went through phase 7, which clears the escort counts (sub_0805CDF0). */
  escortsCleared: boolean;
}

export interface Turn extends FloodTurn {
  s: GameState;
  rules: Ruleset;
  me: number;
  game: GbaGame;
  view: View;
  /** The fog table of phases (gUnknown_03003FC0.unk0d; rain brings fog too). */
  fog: boolean;
  /** The army's profile: its map's record, else the default (defaults.ts). */
  profile: GbaAiProfile;
  /** Facility mix (sub_08061F34): bit 0 an airport on the map, bit 1 a port, whoever owns them. */
  mix: number;
  claims: Claims;
  /** Ride requests (unit +9 bits 3-5, ride.ts) by unit id: AW1's are the units' (`aiRide`), AW2's those of this turn. */
  requests: Map<number, GbaRide>;
  /** AW1: the counts of places taken on transports that this decision set (`reservedOf`). */
  reserved: Map<number, number>;
  /** Units whose service state this decision cleared. */
  served: Set<number>;
  /** AW1: purchase attempts left this turn (build.ts); null before the first purchase. */
  buysLeft: number | null;
  /** The game's seed (a unit's lifelong mode roll) and the turn's (every other draw), see ds/random.ts. */
  gameSeed: number;
  seed: number;
  /** Per enemy unit id: the tiles it can hit this turn (threat.ts), shared by every actor of the decision. */
  enemyReach: Map<number, Uint8Array>;
  /** Turn-start planes worked out on first use: the sector grid (sectors.ts) and the frontier (modes.ts). */
  sectors: Int32Array | null;
  frontier: Uint8Array | null;
  /** AW1: what the turn's start worked out (memo.ts); null: read from the board as it stands. */
  turnStart: GbaTurnStart | null;
  /** The property groups of the Lander zones per movement class (zones.ts, sub_0806209C at turn start). */
  zones: (number[][] | null)[];
  /** The level's options (level-options.ts). */
  options: LevelOptions;
  /** The profile rows as the level plays them (rowOf), worked out on first use. */
  rows: Map<UnitTypeId, GbaAiTypeRow>;
}

/** Service state (unit +9 bits 0-2, sub_08061E98): 1 supply, 2 repair. */
export type Service = 'none' | GbaAiService;

export interface Actor {
  t: Turn;
  u: Unit;
  st: UnitStats;
  cls: AiClass;
  /** The unit type's row of the profile (gUnknown_03004784). */
  row: GbaAiTypeRow;
  /** The unit's stream: its roll, then the luck of its attack estimates (random.md). */
  rng: DsRng;
  /** unit +0x0A: `rand % 100`, drawn each time a phase takes the unit. */
  roll: number;
  /** unit +0x0B: the mode routine (modes.ts). */
  mode: number;
  service: Service;
  /** gUnknown_030045CC bit 1: a service move (own factories allowed as stops, escape allowed). */
  serviceMove: boolean;
  /** Where the unit can go this turn (sub_080202A4: radius min(fuel, move), stopped by enemies), with paths. */
  moves: Moves;
  /** The threat bitmap of this unit (threat.ts), built on first use. */
  threat: Uint8Array | null;
}

export function aiClass(rules: Ruleset, type: Unit['type']): AiClass {
  if (type === 'apc' || type === 'tCopter') return 'transport';
  if (type === 'lander' || type === 'blackBoat') return 'lander';
  const st = unitStats(rules, type);
  if (st.unitClass === 'foot') return 'foot';
  return st.minRange > 1 ? 'indirect' : 'direct';
}

/** The search class (sub_0805A95C, gUnknown_0857680F): 2 land, 4 air, 6 sea. */
export function searchClass(st: UnitStats): 'land' | 'air' | 'sea' {
  if (st.unitClass === 'plane' || st.unitClass === 'copter') return 'air';
  return st.unitClass === 'navy' ? 'sea' : 'land';
}

/** Ships (type +0x1A == 0x20): the sea movement classes. */
export const isShip = (st: UnitStats) => st.moveType === 'sea' || st.moveType === 'lander';

/** facility mix: bit 0 airport, bit 1 port (bases do not count). */
function facilityMix(s: GameState): number {
  let mix = 0;
  for (const tile of s.tiles) {
    if (tile.terrain === 'airport') mix |= 1;
    if (tile.terrain === 'port') mix |= 2;
  }
  return mix;
}

export function newTurn(s: GameState, rules: Ruleset, game: GbaGame, options: LevelOptions = {}): Turn {
  const me = s.current;
  const p = playerAt(s, me);
  const n = s.width * s.height;
  const gs = options.game ?? gameSeed(s);
  return {
    s, rules, me, game, view: { team: p.team, vis: actingVision(s, rules, me) },
    // AW1 picks its step table by the fog flag alone (RunNextAiStep 0x08068524).
    fog: s.fog || (game === 'aw2' && s.weather === 'rain'),
    // AW1's unit map holds every unit not on board for a computer player, hidden and dived ones too (RefreshMapUnits 0x08023EB0).
    allUnits: game === 'aw1',
    profile: p.gbaAiProfile ?? DEFAULT_PROFILE, mix: facilityMix(s),
    claims: { foot: new Int16Array(n), indirect: new Int16Array(n), direct: new Int16Array(n), escort: new Map(), escortsCleared: false }, requests: new Map(), reserved: new Map(), served: new Set(), buysLeft: null,
    gameSeed: gs, seed: turnSeed(s, gs), moveCosts: new Map(), seen: null, enemyReach: new Map(), sectors: null, frontier: null, turnStart: null, zones: [null, null, null],
    options, rows: new Map(),
  };
}

/** A row as a level plays it: careful at least `careful`. */
function tunedRow(row: GbaAiTypeRow, o: LevelOptions): GbaAiTypeRow {
  return o.careful === undefined ? row : { ...row, careful: Math.max(row.careful, o.careful) };
}

/** The profile row of a type (the default one for a type the record lacks), as the level plays it. */
export function rowOf(t: Turn, type: UnitTypeId): GbaAiTypeRow {
  let row = t.rows.get(type);
  if (!row) {
    row = tunedRow(t.profile.rows[type] ?? DEFAULT_PROFILE.rows[type]!, t.options);
    t.rows.set(type, row);
  }
  return row;
}

/** Overrides of the risk test, both games: a level with steady fire, or a CO power running. */
const firesAnyway = (a: Actor) => a.t.options.steadyFire === true || playerAt(a.t.s, a.t.me).powerState !== 'none';

/** sub_0805DB0C and AW1 0x08064874 (both `bhi`): an indirect unit fires when `row[0] > roll`, or a CO power runs; always at a level with steady fire. */
export const fires = (a: Actor) => firesAnyway(a) || a.row.risk > a.roll;

/**
 * Phase 9's soldiers. AW2 (sub_0805DFF4) keeps `row[0] > roll`. AW1's step
 * (0x08064C44) has the comparison reversed: 0x08064C66 compares `row[0]` with
 * the roll and takes `blo` to the attack, so it fires when `row[0] < roll`
 * (row[0] = 100 never fires, 90 fires on rolls 91-99). A sign error of the
 * original game, reproduced as is unless the game has this bug fixed
 * (`soldierFire`): then AW2's test serves both games.
 */
export const soldierFires = (a: Actor) => firesAnyway(a) || (a.t.game === 'aw1' && !fixesBug(a.t.s, 'soldierFire') ? a.row.risk < a.roll : a.row.risk > a.roll);

/** A unit's service state (service.md § 1), which the engine steps as its computer army's turn starts (engine gbaai.ts `stepGbaServiceStates`). */
export const serviceOf = (u: Unit): Service => u.aiService ?? 'none';

/**
 * AW1 lists carried units in the routines that only skip a flag byte equal to UNIT_FLAG_CARRIED (`unit->flags != 8`):
 * a unit loaded in play reads 0x0B for as long as it rides (LoadUnitIntoTransport, ReadyActiveArmyUnits) and keeps its
 * boarding tile in x, y, so those routines see its phantom there, unless the game has this bug fixed (`phantomCargo`).
 */
export const countsPhantoms = (t: Turn) => t.game === 'aw1' && !fixesBug(t.s, 'phantomCargo');

/** A carried unit such a routine skips: every one outside AW1 and its bug, else one the map loaded (flag byte 8). */
export const readsCarried = (t: Turn, u: Unit) => u.carriedBy !== null && (!countsPhantoms(t) || u.mapCargo === true);

/** AW1 counts the places taken apart from the cargo, unless the game has this bug fixed (`loadedByMap`). */
const countsPlaces = (t: Turn) => t.game === 'aw1' && !fixesBug(t.s, 'loadedByMap');

/**
 * The places taken on a transport, which the computer's transport routines test instead of its cargo (unit
 * aiReservedPlaces: DecideEmptyTransportAction, TryUnloadTransport, the Lander's routines). AW1's map lists leave it
 * at 0, so a transport the map loaded reads empty until a soldier looking for a ride corrects it.
 */
export function reservedOf(t: Turn, u: Unit): number {
  return t.reserved.get(u.id) ?? (countsPlaces(t) ? u.aiReserved ?? u.cargo.length : u.cargo.length);
}

/** Sets that count, a 2-bit field. */
export function reserve(t: Turn, u: Unit, places: number): void {
  if (countsPlaces(t)) t.reserved.set(u.id, places & 3);
}

/** sub_0805D438's setup of a unit taken by phase `phase`: row, roll, service state, reach. */
export function newActor(t: Turn, u: Unit, phase: number): Actor {
  const st = unitStats(t.rules, u.type);
  const row = rowOf(t, u.type);
  const rng = unitStream(t.seed, phase, powerIndex(playerAt(t.s, t.me).powerState), u.id);
  return {
    t, u, st, cls: aiClass(t.rules, u.type), row, rng, roll: rng.below(100), mode: modeOf(t, u), service: serviceOf(u), serviceMove: false,
    moves: destinations(t.s, t.rules, u, t.view, t.allUnits ? () => true : undefined), threat: null,
  };
}

export const tileOf = (a: Actor) => tileIndex(a.t.s, a.u.x, a.u.y);
export const isEnemy = (t: Turn, owner: number) => !sameTeam(t.s, owner, t.me);
/** Movement cost to a tile this turn, -1 when out of reach. */
export const reachCost = (a: Actor, idx: number) => a.moves.reach.get(idx)?.cost ?? -1;

/** The unit the team sees on a tile, the actor excepted (it is off the unit map while it decides, modes.md § 0). */
export function seenAt(a: Actor, idx: number): Unit | undefined {
  const { s, view } = a.t;
  return visibleUnitAt(s, view, idx % s.width, Math.floor(idx / s.width), a.u.id);
}

/**
 * Enemy units the team sees, in slot order (sub_08020DBC, sub_080257C0: hidden subs and units in fog skipped).
 * With `aboard`, carried ones too, for the routines that never test for them: a unit on board keeps the
 * coordinates of its boarding tile (written at loading, AW1 0x08026046), so the original still sees a phantom
 * there, whatever its transport does since, and tests the fog on that tile.
 */
export function visibleEnemies(t: Turn, aboard: boolean): Unit[] {
  const seen = t.s.units.filter(
    (u) => (aboard || u.carriedBy === null) && isEnemy(t, u.owner) && canSeeUnit(t.s, t.view.vis, t.view.team, u.carriedBy === null ? u : { ...u, carriedBy: null }),
  );
  // AW1's lists walk army by army, then slot by slot (ListEnemyUnitsWorthAttacking 0x08060A5C); each army's units are already in slot order.
  return t.game === 'aw1' ? seen.sort((x, y) => x.owner - y.owner) : seen;
}

/** Army bytes +0x0C..+0x0F plus one (sub_08061DA8, sub_08061CF8) [inferred: its cities, bases, airports and ports]; `null`: the neutral ones. */
export function holdings(t: Turn, owner: number | null): number {
  let n = 1;
  for (const tile of t.s.tiles) if (tile.owner === owner && HELD.has(tile.terrain)) n++;
  return n;
}

/** Terrain stars × 10 of a tile (gUnknown_085D584C), 0 for air units. */
export function starValue(a: Actor, idx: number): number {
  if (searchClass(a.st) === 'air') return 0;
  return (a.t.rules.terrains[a.t.s.tiles[idx]!.terrain]?.defenseStars ?? 0) * 10;
}

/** The sides of a tile on the map, left, right, up, down (the original's order of sub_08058DEC, sub_0805A854, sub_0805ACA8). */
export function sides(a: Actor, idx: number): number[] {
  const { width, height } = a.t.s;
  const x = idx % width;
  const y = Math.floor(idx / width);
  const out: number[] = [];
  if (x > 0) out.push(idx - 1);
  if (x + 1 < width) out.push(idx + 1);
  if (y > 0) out.push(idx - width);
  if (y + 1 < height) out.push(idx + width);
  return out;
}

/** The last side of `idx` (in `sides` order) that `ok` accepts, -1 for none: the originals keep overwriting their pick. */
export const lastSide = (a: Actor, idx: number, ok: (n: number) => boolean) => sides(a, idx).filter(ok).pop() ?? -1;

/** The unit standing on the tile whatever the fog, the actor excepted (it is off the unit map while it decides). */
const standingOn = (a: Actor, idx: number) => a.t.s.units.find((u) => u.carriedBy === null && u.id !== a.u.id && tileIndex(a.t.s, u.x, u.y) === idx);
export const occupied = (a: Actor, idx: number) => standingOn(a, idx) !== undefined;
/** The unit of the computer's unit map on a tile, what its stops, joins, drops and captures test (CanAiUnitStopAtCell 0x0806049C): any unit in AW1 (see `allUnits`), the one the team sees in AW2. */
export const mapUnit = (a: Actor, idx: number) => (a.t.allUnits ? standingOn(a, idx) : seenAt(a, idx));

/**
 * The movement the computer plans with: AW1 reads the type's own (SortAiUnitQueue 0x0806417C, GetMovementPointsLimitedByFuel
 * 0x0805F1F8, RequestTransportIfFaster 0x08063068), without the CO's bonus, which only its movement range adds
 * (CalculateUnitMovementRange); AW2 the CO-adjusted one (sub_08042D1C).
 */
export const planMove = (t: Turn, u: Unit) => (t.game === 'aw1' ? unitStats(t.rules, u.type).move : movePoints(t.s, t.rules, u));

/** Integer division as the GBA's __divsi3 does it, 0 for a zero divisor (the library's __div0 path). */
export const div = (a: number, b: number) => (b === 0 ? 0 : Math.trunc(a / b));
/** The tile is open to `u` (the actor by default). */
export const passable = (a: Actor, idx: number, u: Unit = a.u) => tileMoveCost(a.t.s, a.t.rules, u, idx % a.t.s.width, Math.floor(idx / a.t.s.width)) > 0;

/** sub_08026FD0: a tile its team owns. */
export function teamOwned(t: Turn, idx: number): boolean {
  const owner = t.s.tiles[idx]!.owner;
  return owner !== null && !isEnemy(t, owner);
}

/** sub_08059A0C's entries: a listed property (or silo) the team does not own. */
export const unownedTarget = (t: Turn, idx: number) => isListed(t.s.tiles[idx]!.terrain) && !teamOwned(t, idx);
