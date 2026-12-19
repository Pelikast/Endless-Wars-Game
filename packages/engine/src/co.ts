import type { GameId, TerrainId, Weather } from './ids.js';
import type { UnitClass } from './rules.js';

/**
 * CO model. It follows Dual Strike's CoPowerBlock (docs/research/awds), the
 * most expressive of the three games: AW1 and AW2 COs are written in the same
 * shape. A CO has one block per power state (day-to-day, CO Power, Super CO
 * Power); the active block replaces the others entirely.
 */

/** Rows a block can change: the unit's class, or its combat role. */
export type CombatRole = 'directCombat' | 'indirectCombat' | 'transport' | 'explodes';
export type StatRowKey = UnitClass | CombatRole;

export interface StatRow {
  firepower?: number;
  defense?: number;
  move?: number;
  range?: number;
  /** Terrain defense x10 added on the unit's tile (AW1 Drake's navy: 20). */
  terrain?: number;
}

/** Bit-like abilities (CO_SKILL1_* / CO_SKILL2_* in Dual Strike). */
export type CoSkill =
  | 'hiddenHp'
  | 'deployFromCities'
  | 'counterFirst'
  | 'piercingVision'
  | 'doubleTerrain'
  | 'snowFirepower'
  | 'airFuelSaving'
  | 'damageToFunds'
  | 'indirectDefense20'
  | 'indirectDefense40'
  | 'indirectDefense80'
  | 'fundsPerProperty'
  | 'terrainFirepower';

export type MoveChartId =
  | 'default'
  | 'prairieDog'
  | 'pathfinder'
  | 'prairiePath'
  | 'free'
  /** AW1 Sami's CO Power: foot units pay 1 on rivers and mountains. */
  | 'samiClear'
  | 'samiSnow'
  | 'samiRain';

export interface CoBlock {
  /** Offsets per unit class / combat role. Foot units only use their class row. */
  stats?: Partial<Record<StatRowKey, StatRow>>;
  skills?: CoSkill[];
  vision?: number;
  /** Extra shown HP repaired on properties each day (Rachel +1). */
  repair?: number;
  /** Good luck roll maximum (random % goodLuck). 10 for most COs. */
  goodLuck: number;
  badLuck?: number;
  /** Fixed amount taken off every luck roll (AW1 Sonja: 15). */
  luckPenalty?: number;
  /**
   * Army-wide firepower / defense offsets in percent (AW1: Kanbei, Sturm and
   * every CO Power). Kept apart from the unit rows because AW1 multiplies the
   * two; the other games add them.
   */
  firepower?: number;
  defense?: number;
  /** Power charge offset in percent (AW1 Kanbei: his units count 20 % more). */
  chargePercent?: number;
  /** Counterattack damage offset in percent. */
  counter?: number;
  /** Unit cost offset in percent (Kanbei +20, Colin -20). */
  costPercent?: number;
  /** Capture rate offset in percent (Sami +50; 1900 captures at once). */
  captureRate?: number;
  /** Firepower per owned Com Tower (10 for most COs). */
  towerFirepower: number;
  towerDefense?: number;
  /** Terrain stars taken off every enemy unit (Sonja). */
  terrainStarCut?: number;
  /** Firepower on given terrains (Jake on plains, Koal on roads, Kindle on properties). */
  terrainFirepower?: Partial<Record<TerrainId, number>>;
  moveChart?: MoveChartId;
  /** Movement chart per weather (AW2: Olaf treats rain as snow, Drake ignores rain, Sturm...). */
  weatherCharts?: Partial<Record<Weather, MoveChartId | Weather>>;
  /** One-shot effect when the power starts (Blizzard, Black Storm...): see powers.ts. */
  activate?: string;
  /** Effect applied to each own unit when the power starts (UnitRepair2HP...). */
  unitBonus?: string;
  /** Which own units `unitBonus` applies to (UnitHighlightFootUnits...). */
  affects?: string;
  /**
   * Firepower/defense set while the power runs. PowerDefaultBonus gives +10
   * to both (AW2: defense only); Colin's MoneyMultiplier and Kindle's UrbanMultiplier differ.
   */
  calcBonus?: string;
}

export interface CoDef {
  id: string;
  game: GameId;
  /** Star costs; 0 for a CO without that power (Von Bolt has no CO Power, AW1 has no Super). */
  powerStars: number;
  superStars: number;
  /**
   * AW1: the power's cost in funds of damage, used instead of stars x 9000
   * (powerStars is then only for display).
   */
  powerCharge?: number;
  /** [day-to-day, CO Power, Super CO Power] */
  blocks: [CoBlock, CoBlock, CoBlock];
  /** Percent added to the random weather's chances while this CO is in the game (AW1/AW2: only Drake's rain, +7). */
  weatherChance?: { snow?: number; rain?: number };
  /**
   * Dual Strike tag battles, keyed by partner CO id (same game): `stars` (1-3)
   * adds 5 good luck each while that partner is the back CO
   * (Player_GetGoodLuck), `firepower` is the bonus in percent during a tag
   * power (CoRecord.tagFirepower - 100).
   */
  tag?: { stars?: Record<string, number>; firepower?: Record<string, number> };
}

export type PowerState = 'none' | 'power' | 'superPower';

export function powerIndex(p: PowerState): 0 | 1 | 2 {
  return p === 'none' ? 0 : p === 'power' ? 1 : 2;
}

/** The block a CO-less player uses: no change but the defaults. */
export const NO_CO_BLOCK: CoBlock = { goodLuck: 10, towerFirepower: 10 };
