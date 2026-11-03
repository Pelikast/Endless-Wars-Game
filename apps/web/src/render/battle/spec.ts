import type { Landscape, TerrainId, UnitTypeId, Weather } from '@awm/engine';

/** One side of a battle screen, as the game screen describes it. */
export interface BattleSideSpec {
  type: UnitTypeId;
  /** Index in `ARMY_ORDER` (palette and army style). */
  army: number;
  hpBefore: number;
  hpAfter: number;
  terrain: TerrainId;
  /** Fires its secondary weapon. */
  secondary: boolean;
  /** Army index of the tile's owner (an HQ's background), -1 for none. */
  tileArmy: number;
  /** Dual Strike CO id (`DS_COS`) of the unit's player, for the face and its line; 0 or absent: none. */
  co?: number;
  /** Terrain defence x10 of the unit's tile (`terrainDefense10`), for the stars of the panel. */
  defense?: number;
}

export interface BattleSpec {
  /** Left and right sides. */
  sides: [BattleSideSpec, BattleSideSpec];
  attacker: 0 | 1;
  countered: boolean;
  /** The map's landscape (backgrounds of Dual Strike's tilesets); normal when absent. */
  landscape?: Landscape;
  /** The weather the fight takes place in; clear when absent. */
  weather?: Weather;
}

/**
 * The landscape the battle's backgrounds are painted in: the map's, but snow while it snows, as
 * the map turns to its snow palette (Olaf's Blizzard); Dual Strike's kit has the snow tileset's
 * backgrounds.
 */
export function battleLandscape(spec: Pick<BattleSpec, 'landscape' | 'weather'>): Landscape | undefined {
  return spec.weather === 'snow' ? 'snow' : spec.landscape;
}

/** The other side's index. */
export const otherSide = (i: 0 | 1): 0 | 1 => (i ^ 1) as 0 | 1;
