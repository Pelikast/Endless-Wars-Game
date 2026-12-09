import {
  firepowerBonus,
  pickWeapon,
  terrainDefense10,
  type GameEvent,
  type GameState,
  type Landscape,
  type Ruleset,
  type TerrainId,
  type Unit,
  type UnitTypeId,
  type Weather,
} from '@awm/engine';
import { ARMY_ORDER, DS_COS } from '@awm/rom';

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

/** `unit` fighting `target` from (x, y), as the battle screen draws it. */
function sideOf(s: GameState, rules: Ruleset, unit: Unit, x: number, y: number, hpAfter: number, target: Unit): BattleSideSpec {
  const armyOf = (player: number) => ARMY_ORDER.indexOf(s.players[player]?.army ?? '');
  const tile = s.tiles[y * s.width + x];
  const owner = tile?.owner;
  return {
    type: unit.type,
    army: Math.max(0, armyOf(unit.owner)),
    hpBefore: unit.hp,
    hpAfter,
    terrain: tile?.terrain ?? 'plain',
    defense: terrainDefense10(s, rules, unit, tile?.terrain ?? 'plain'),
    tileArmy: owner === null || owner === undefined ? -1 : armyOf(owner),
    secondary: pickWeapon(rules, unit, target, firepowerBonus(s, rules, unit))?.weapon === 'secondary',
    co: Math.max(0, (DS_COS as readonly (string | null)[]).indexOf(s.players[unit.owner]?.co?.id ?? '')),
  };
}

/**
 * A fight of the game (`battle` event) as its battle screen: both units as they were before it,
 * the attacker firing from `from` (where it moved to) and standing on the side it comes from on
 * the map, in the map's landscape and the weather of the day.
 */
export function battleSpecOf(
  s: GameState,
  rules: Ruleset,
  landscape: Landscape | undefined,
  e: Extract<GameEvent, { type: 'battle' }>,
  atk: Unit,
  def: Unit,
  from: readonly [number, number],
): BattleSpec {
  const [ax, ay] = from;
  const a = sideOf(s, rules, atk, ax, ay, e.attackerHp, def);
  const d = sideOf(s, rules, def, def.x, def.y, e.defenderHp, atk);
  const left = ax < def.x || (ax === def.x && ay < def.y) ? 0 : 1;
  return {
    sides: left === 0 ? [a, d] : [d, a],
    attacker: left,
    countered: e.countered,
    ...(landscape ? { landscape } : {}),
    ...(s.weather !== 'clear' ? { weather: s.weather } : {}),
  };
}

/** The other side's index. */
export const otherSide = (i: 0 | 1): 0 | 1 => (i ^ 1) as 0 | 1;
