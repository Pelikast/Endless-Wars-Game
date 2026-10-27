import type { GameId, MoveType, TerrainId, UnitTypeId, Weather } from './ids.js';

/** Broad unit families, used by CO modifiers and targeting. */
export type UnitClass = 'foot' | 'vehicle' | 'copter' | 'plane' | 'sea';

/**
 * Damage chart row of one weapon: base damage in percent against each
 * target. `subDived` / `stealthHidden` are the separate columns the games use
 * for a dived Sub and a hidden Stealth. Missing or 0: cannot hit.
 */
export type ChartRow = Partial<Record<UnitTypeId | 'subDived' | 'stealthHidden' | 'pipeSeam', number>>;

/** Fixed stats of one unit type in one game. */
export interface UnitStats {
  cost: number;
  move: number;
  moveType: MoveType;
  unitClass: UnitClass;
  fuel: number;
  /** Fuel burnt at the start of each of the owner's days (planes 5, copters 2, ships 1). */
  fuelPerDay: number;
  /** Replaces fuelPerDay while dived / hidden (Sub 5, Stealth 8). */
  fuelPerDayHidden?: number;
  vision: number;
  /** Primary weapon ammo. 0: no primary weapon (Infantry and Recon only have a machine gun, which needs none). */
  ammo: number;
  /** 1 for direct attackers, 2+ for indirect. 0: no weapon. */
  minRange: number;
  maxRange: number;
  primary?: ChartRow;
  secondary?: ChartRow;
  canCapture?: boolean;
  /** Transport capacity and what it may carry. */
  carries?: { capacity: number; types: UnitTypeId[] };
  /** Resupplies adjacent units (APC, Black Boat) or carried units (Carrier). */
  supplies?: 'adjacent' | 'cargo';
  /** Black Boat repair action. */
  canRepair?: boolean;
  canDive?: boolean;
  canHide?: boolean;
  /** Destroyed when its fuel hits 0 (air and sea units). */
  sinksWithoutFuel?: boolean;
  /** Power meter charge per shown HP lost (DS only; older games use cost). */
  chargePerHp?: number;
}

export interface TerrainStats {
  defenseStars: number;
  /** Funds per turn when owned. */
  income?: number;
  /** Capture points (20 for every property in the three games). */
  capturePoints?: number;
  /** Unit classes repaired and resupplied here by the owner. */
  repairs?: UnitClass[];
  /** Unit classes this property builds. */
  builds?: UnitClass[];
  /** Hit points of a destructible tile (pipe seam: 99). */
  hp?: number;
  /** Vision bonus or fog behaviour: true when units on it are hidden in fog unless adjacent. */
  hidesInFog?: boolean;
}

/** Movement cost per terrain for one move type. 0 or missing: impassable. */
export type MoveCostRow = Partial<Record<TerrainId, number>>;

/** Everything one game defines. Built from ROM extraction (see tools/extract). */
export interface GameRules {
  game: GameId;
  units: Partial<Record<UnitTypeId, UnitStats>>;
  terrains: Partial<Record<TerrainId, TerrainStats>>;
  /** moveCosts[weather][moveType][terrain] */
  moveCosts: Partial<Record<Weather, Partial<Record<MoveType, MoveCostRow>>>>;
  /** Default luck range (10 in every game: 0-9). */
  goodLuck: number;
  /** HP repaired per day on an owned property, internal units (20 = 2 shown HP). */
  repairHp: number;
}

/**
 * What a map creator picked. `base` is the game whose formulas and engine
 * behaviour apply; units and terrain can each come from any game.
 */
export interface RulesetChoice {
  base: GameId;
  units?: Partial<Record<UnitTypeId, GameId>>;
  /** Unit types that cannot be built on this map. */
  bannedUnits?: UnitTypeId[];
  terrain?: GameId;
}

/** A ruleset resolved against the game data, ready for the engine. */
export interface Ruleset {
  choice: RulesetChoice;
  base: GameId;
  units: Partial<Record<UnitTypeId, UnitStats & { from: GameId }>>;
  terrains: Partial<Record<TerrainId, TerrainStats>>;
  moveCosts: GameRules['moveCosts'];
  goodLuck: number;
  repairHp: number;
}

const FALLBACK_ORDER: Record<GameId, GameId[]> = {
  aw1: ['aw1', 'aw2', 'awds'],
  aw2: ['aw2', 'awds', 'aw1'],
  awds: ['awds', 'aw2', 'aw1'],
};

export function resolveRuleset(
  choice: RulesetChoice,
  data: Partial<Record<GameId, GameRules>>,
): Ruleset {
  const get = (g: GameId): GameRules => {
    const r = data[g];
    if (!r) throw new Error(`rules for ${g} are not loaded`);
    return r;
  };
  const baseRules = get(choice.base);
  const banned = new Set(choice.bannedUnits ?? []);
  const units: Ruleset['units'] = {};
  const allTypes = new Set<UnitTypeId>();
  for (const g of Object.values(data)) {
    if (g) for (const t of Object.keys(g.units) as UnitTypeId[]) allTypes.add(t);
  }
  for (const type of allTypes) {
    if (banned.has(type)) continue;
    const wanted = choice.units?.[type];
    const order = wanted ? [wanted, ...FALLBACK_ORDER[choice.base]] : FALLBACK_ORDER[choice.base];
    // Without an explicit choice, a unit only exists if the base game has it.
    const candidates = wanted ? order : [choice.base];
    for (const g of candidates) {
      const stats = data[g]?.units[type];
      if (stats) {
        units[type] = { ...stats, from: g };
        break;
      }
    }
  }
  // Fill chart columns for targets the attacker's game never had (an AW1
  // Tank shooting a DS Megatank): take the value from the nearest game that
  // has both units.
  for (const [type, stats] of Object.entries(units) as [UnitTypeId, NonNullable<Ruleset['units'][UnitTypeId]>][]) {
    for (const weapon of ['primary', 'secondary'] as const) {
      const row = stats[weapon];
      if (!row) continue;
      const filled: ChartRow = { ...row };
      for (const target of Object.keys(units) as UnitTypeId[]) {
        if (filled[target] !== undefined) continue;
        for (const g of FALLBACK_ORDER[stats.from]) {
          const v = data[g]?.units[type]?.[weapon]?.[target];
          if (v !== undefined) {
            filled[target] = v;
            break;
          }
        }
      }
      stats[weapon] = filled;
    }
  }
  const terrainRules = get(choice.terrain ?? choice.base);
  return {
    choice,
    base: choice.base,
    units,
    terrains: { ...baseRules.terrains, ...terrainRules.terrains },
    moveCosts: terrainRules.moveCosts,
    goodLuck: baseRules.goodLuck,
    repairHp: baseRules.repairHp,
  };
}

export function moveCost(rules: Ruleset, weather: Weather, moveType: MoveType, terrain: TerrainId): number {
  const row = rules.moveCosts[weather]?.[moveType] ?? rules.moveCosts.clear?.[moveType];
  return row?.[terrain] ?? 0;
}
