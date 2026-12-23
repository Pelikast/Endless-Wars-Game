import type { CoDef, MoveChartId } from './co.js';
import { applyCustomRules, DEFAULT_GENERAL, type CustomRules, type ResolvedGeneral } from './custom.js';
import type { GameId, MoveType, TerrainId, UnitTypeId, Weather } from './ids.js';
import type { StructureStats, StructureType } from './structures.js';

/** Unit classes as Dual Strike's tables have them; CO stat rows key on these. */
export type UnitClass = 'foot' | 'directVehicle' | 'indirectVehicle' | 'plane' | 'copter' | 'navy' | 'all';

/**
 * Damage chart row of one weapon: base damage in percent against each
 * target. `subDived` / `stealthHidden` are the separate columns the games use
 * for a dived Sub and a hidden Stealth; `tile` is a pipe seam; `structure` and
 * `weakPoint` are Dual Strike's map objects and Grand Bolt weak points. Missing: cannot hit.
 */
export type ChartColumn = UnitTypeId | 'subDived' | 'stealthHidden' | 'tile' | 'structure' | 'weakPoint';
export type ChartRow = Partial<Record<ChartColumn, number>>;

/** Fixed stats of one unit type in one game, read from the ROM. */
export interface UnitStats {
  cost: number;
  move: number;
  moveType: MoveType;
  unitClass: UnitClass;
  fuel: number;
  /** Fuel burnt at the start of each of the owner's days (planes 5, copters 2, ships 1). */
  fuelPerDay: number;
  vision: number;
  /** Primary weapon ammo. 0: no primary weapon (Infantry and Recon only have a machine gun, which needs none). */
  ammo: number;
  /** 1 for direct attackers, 2+ for indirect. 0: no weapon. */
  minRange: number;
  maxRange: number;
  primary?: ChartRow;
  secondary?: ChartRow;
  /** Transport capacity and the unit types it takes aboard. */
  carries?: { capacity: number; types: UnitTypeId[] };
  /** Terrains where the owner repairs and resupplies this unit. */
  repairOn: TerrainId[];
  /** Power meter charge per shown HP lost (Dual Strike). */
  chargePerHp: number;
  /** Can capture properties (Infantry and Mech in the exact games). */
  captures?: boolean;
}

export interface TerrainStats {
  defenseStars: number;
  /** Funds per turn for the owner; absent: the map's funds per property on income properties. */
  income?: number;
}

/** Movement cost per terrain for one move type. -1 or missing: impassable. */
export type MoveCostRow = Partial<Record<TerrainId, number>>;
export type MoveChart = Partial<Record<MoveType, MoveCostRow>>;

/** Everything one game defines. Generated from the ROMs by tools/extract. */
export interface GameRules {
  game: GameId;
  units: Partial<Record<UnitTypeId, UnitStats>>;
  terrains: Partial<Record<TerrainId, TerrainStats>>;
  /** Movement charts by id; 'default' always exists. */
  moveCharts: Partial<Record<MoveChartId | Weather, MoveChart>>;
  /** Chart used under a weather when the CO block does not pick one (AW2 snow, rain). */
  weatherChart?: Partial<Record<Weather, MoveChartId | Weather>>;
  /** Fuel burnt per movement point by weather (Dual Strike snow: 2). Default 1. */
  fuelRate?: Partial<Record<Weather, number>>;
  cos: Record<string, CoDef>;
  /** Black Hole's map objects (AW2, Dual Strike). */
  structures?: Partial<Record<StructureType, StructureStats>>;
}

/**
 * What a map creator picked. `base` is the game whose formulas and engine
 * behaviour apply; units can each come from any game.
 */
export interface RulesetChoice {
  base: GameId;
  units?: Partial<Record<UnitTypeId, GameId>>;
  /** Unit types that cannot be built on this map. */
  bannedUnits?: UnitTypeId[];
  /** Custom rules on top of the exact ones; absent: the exact games' rules. */
  custom?: CustomRules;
}

/** A ruleset resolved against the game data, ready for the engine. */
export interface Ruleset {
  choice: RulesetChoice;
  base: GameId;
  units: Partial<Record<UnitTypeId, UnitStats & { from: GameId }>>;
  terrains: Partial<Record<TerrainId, TerrainStats>>;
  moveCharts: GameRules['moveCharts'];
  weatherChart: NonNullable<GameRules['weatherChart']>;
  fuelRate: NonNullable<GameRules['fuelRate']>;
  /** Every CO from every loaded game, keyed "game:id" (e.g. "awds:sami"). */
  cos: Record<string, CoDef>;
  general: ResolvedGeneral;
  /** Map structures: the base game's, else the nearest game's that has them (AW1 has none). */
  structures: NonNullable<GameRules['structures']>;
  /** True when the map changes any rule of the exact games. */
  custom: boolean;
}

/** Deep copy of plain JSON data (rules are JSON, so no structuredClone needed). */
export function cloneData<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** Whether `base` is one of the two GBA games, which share rules Dual Strike does not have. */
export const isGbaBase = (base: GameId): base is 'aw1' | 'aw2' => base === 'aw1' || base === 'aw2';

const FALLBACK_ORDER: Record<GameId, GameId[]> = {
  aw1: ['aw1', 'aw2', 'awds'],
  aw2: ['aw2', 'awds', 'aw1'],
  awds: ['awds', 'aw2', 'aw1'],
};

export function resolveRuleset(choice: RulesetChoice, data: Partial<Record<GameId, GameRules>>): Ruleset {
  const baseRules = data[choice.base];
  if (!baseRules) throw new Error(`rules for ${choice.base} are not loaded`);
  const banned = new Set(choice.bannedUnits ?? []);
  const units: Ruleset['units'] = {};
  const allTypes = new Set<UnitTypeId>();
  for (const g of Object.values(data)) {
    if (g) for (const t of Object.keys(g.units) as UnitTypeId[]) allTypes.add(t);
  }
  for (const type of allTypes) {
    if (banned.has(type)) continue;
    // Without an explicit choice, a unit exists only if the base game has it.
    const from = choice.units?.[type] ?? choice.base;
    const stats = data[from]?.units[type];
    if (stats) units[type] = { captures: type === 'infantry' || type === 'mech', ...cloneData(stats), from };
  }
  // Fill chart columns for targets the attacker's game never had (an AW1
  // Tank shooting a DS Megatank): take the value from the nearest game that
  // has both units.
  for (const [type, stats] of Object.entries(units) as [UnitTypeId, UnitStats & { from: GameId }][]) {
    for (const weapon of ['primary', 'secondary'] as const) {
      const row = stats[weapon];
      if (!row) continue;
      const filled: ChartRow = { ...row };
      for (const target of Object.keys(units) as UnitTypeId[]) {
        if (filled[target] !== undefined) continue;
        for (const g of FALLBACK_ORDER[stats.from]) {
          const other = data[g]?.units[type];
          if (!other || !data[g]?.units[target]) continue;
          // The other game knows both units: its chart is the answer, even
          // when that answer is "cannot hit".
          const v = other[weapon]?.[target];
          if (v !== undefined) filled[target] = v;
          break;
        }
      }
      stats[weapon] = filled;
    }
  }
  const cos: Record<string, CoDef> = {};
  for (const g of Object.values(data)) {
    if (g) for (const co of Object.values(g.cos)) cos[`${g.game}:${co.id}`] = cloneData(co);
  }
  const exact: Ruleset = {
    choice,
    base: choice.base,
    units,
    terrains: cloneData(baseRules.terrains),
    moveCharts: cloneData(baseRules.moveCharts),
    weatherChart: baseRules.weatherChart ?? {},
    fuelRate: baseRules.fuelRate ?? {},
    cos,
    general: { ...DEFAULT_GENERAL },
    structures: cloneData(FALLBACK_ORDER[choice.base].map((g) => data[g]?.structures).find((x) => x) ?? {}),
    custom: false,
  };
  return choice.custom ? applyCustomRules(exact, choice.custom) : exact;
}

export function moveCost(
  rules: Ruleset,
  chart: MoveChartId | Weather | undefined,
  weather: Weather,
  moveType: MoveType,
  terrain: TerrainId,
): number {
  const id = chart ?? rules.weatherChart[weather] ?? 'default';
  const row = (rules.moveCharts[id] ?? rules.moveCharts.default)?.[moveType];
  const cost = row?.[terrain] ?? -1;
  return cost > 0 ? cost : -1;
}
