import type { GameId, TerrainId, UnitTypeId } from './ids.js';
import type { UnitClass } from './rules.js';

/**
 * Who a modifier applies to. Selectors match a unit if any listed key does:
 * 'all', its class, its type, or 'direct' / 'indirect' by its range.
 */
export type UnitSelector = 'all' | 'direct' | 'indirect' | UnitClass | UnitTypeId;
export type BySelector = Partial<Record<UnitSelector, number>>;

/**
 * Numeric effects of a CO, either day-to-day or while a power is active.
 * Values add up: a power's modifiers are added on top of the day-to-day ones
 * unless `replaceD2D` is set on the power.
 */
export interface CoModifiers {
  firepower?: BySelector;
  defense?: BySelector;
  move?: BySelector;
  /** Range bonus for indirect units (Grit, Jake on plains in DS...). */
  range?: BySelector;
  vision?: BySelector;
  /** Firepower per terrain star of the tile the attacker stands on (Lash). */
  firepowerPerStar?: number;
  /** Firepower when standing on given terrains (Jake on plains, Koal on roads). */
  firepowerOnTerrain?: Partial<Record<TerrainId, number>>;
  /** Extra terrain stars (Lash SCOP doubles: use terrainStarsMultiplier). */
  terrainStarsBonus?: number;
  terrainStarsMultiplier?: number;
  /** Replaces the default good luck range (Nell, Flak, Jugger...). */
  goodLuck?: number;
  badLuck?: number;
  /** Extra firepower when counterattacking (Kanbei SCOP, Sonja). */
  counterBonus?: number;
  /** Counter strikes first (Sonja's Counter Break). */
  counterFirst?: boolean;
  /** Unit cost in percent (Colin 80, Kanbei 120, Hachi 90 / 50 on power). */
  costPercent?: number;
  /** Capture rate in percent of shown HP (Sami 150, Sami SCOP: instant). */
  capturePercent?: number;
  /** Extra funds per property, percent (Colin's Gold Rush is an effect instead). */
  incomePercent?: number;
  /** Every passable tile costs 1 movement point. */
  moveCostOne?: boolean;
  /** Extra daily fuel burn (Eagle air units -2 in AW2: negative values). */
  fuelPerDay?: BySelector;
  /** Daily repair bonus on properties, internal HP. */
  repairHp?: number;
  /** Units are unaffected by weather (Olaf snow, Drake rain...). */
  ignoresWeather?: Partial<Record<'rain' | 'snow' | 'sandstorm', boolean>>;
  /** Sees into woods and reefs / all fog (Sonja, Sonja SCOP). */
  piercesFogCover?: boolean;
  /** Hides HP of own units from enemies (Sonja). */
  hidesHp?: boolean;
}

/** One-shot effects run when a power is activated. Interpreted by powers.ts. */
export type PowerEffect =
  | { kind: 'healAll'; hp: number; selector?: UnitSelector }
  | { kind: 'damageAllEnemies'; hp: number; selector?: UnitSelector; minHp?: number }
  | { kind: 'fundsPercent'; percent: number }
  | { kind: 'setWeather'; weather: 'clear' | 'rain' | 'snow' | 'sandstorm'; days: number }
  | { kind: 'refreshUnits'; selector?: UnitSelector } // Eagle's Lightning Strike
  | { kind: 'missile'; hp: number; target: 'mostValue' | 'mostHp' | 'mostInfantry'; count: number }
  | { kind: 'drainEnemyPower'; percent: number }
  | { kind: 'resupplyAll' }
  | { kind: 'custom'; id: string };

export interface CoPower {
  /** Cost in stars; the meter fills by 1 star = 9000 funds of damage in AW2/DS (see powers.ts). */
  stars: number;
  modifiers: CoModifiers;
  effects?: PowerEffect[];
  /** True when the power's modifiers replace the day-to-day ones instead of stacking. */
  replaceD2D?: boolean;
}

export interface CoDef {
  id: string;
  game: GameId;
  d2d: CoModifiers;
  power?: CoPower;
  superPower?: CoPower;
}

export type PowerState = 'none' | 'power' | 'superPower';

/** Every CO power in AW2 and DS gives +10% firepower and defense to all units on top of its own effect. */
export const POWER_BASE_BONUS: Record<GameId, number> = { aw1: 0, aw2: 10, awds: 10 };

export function selectorValue(map: BySelector | undefined, type: UnitTypeId, cls: UnitClass, indirect: boolean): number {
  if (!map) return 0;
  let v = map.all ?? 0;
  v += map[cls] ?? 0;
  v += map[type] ?? 0;
  v += (indirect ? map.indirect : map.direct) ?? 0;
  return v;
}
