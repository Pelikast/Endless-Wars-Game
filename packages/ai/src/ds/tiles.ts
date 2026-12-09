import { hasSkill, isProperty, playerAt, sameTeam, terrainDefense10, unitStats, type TerrainId, type Unit } from '@awm/engine';
import { visibleUnitAt } from '../options.js';
import { canRepairAt, STAY, tileOf, type Actor, type Outcome } from './context.js';
import { enemyAt, perform } from './perform.js';
import { fillMoves, manhattan, neighbours, WHOLE_MAP } from './range.js';
import { danger, underLimits } from './threat.js';

/**
 * Where a unit stops (ai_tile_search.c, ai_unit_move.c): the tile to fire
 * from, the tiles it may end on, the step toward a destination, the safest
 * tile and the retreats to a repair property.
 */

const FACTORIES: readonly TerrainId[] = ['base', 'airport', 'port'];
const isFactory = (t: TerrainId) => FACTORIES.includes(t);

/** The unit standing on a tile as the team sees it, other than the actor (lifted off the map while it thinks). */
export function occupant(a: Actor, idx: number): Unit | undefined {
  const { s } = a.t;
  return visibleUnitAt(s, a.t.view, idx % s.width, Math.floor(idx / s.width), a.u.id);
}

/** Move cost of a tile this turn, -1 out of reach (rangeMap after RangeMap_FillUnitMoves). */
export const reachCost = (a: Actor, idx: number) => a.moves.reach.get(idx)?.cost ?? -1;

/** Reachable tiles in the original's scan order (row-major). */
export function reachable(a: Actor): number[] {
  return [...a.moves.reach.keys()].sort((x, y) => x - y);
}

const ownTeam = (a: Actor, idx: number) => {
  const owner = a.t.s.tiles[idx]!.owner;
  return owner !== null && sameTeam(a.t.s, owner, a.t.me);
};

/** Terrain stars x 10 the unit gets on a tile (air units 0), Unit_GetTerrainStars. */
export function stars(a: Actor, idx: number): number {
  return terrainDefense10(a.t.s, a.t.rules, a.u, a.t.s.tiles[idx]!.terrain);
}

/** AiTile_ScoreAttackFrom: low threat first, then repair tile, threat, firepower terrain, stars, cost. -1: not a stand tile. */
function scoreAttackFrom(a: Actor, idx: number): number {
  const cost = reachCost(a, idx);
  if (cost < 0 || cost > a.usable || occupant(a, idx)) return -1;
  const { s } = a.t;
  const terrain = s.tiles[idx]!.terrain;
  const threat = danger(a, idx);
  let score = Math.max(0, 15 - cost);
  const factory = isFactory(terrain) && ownTeam(a, idx);
  if (!factory) score += (Math.trunc(stars(a, idx) / 10) + 1) << 4;
  if (hasSkill(s, a.u.owner, 'terrainFirepower') && stars(a, idx) > 0 && a.st.minRange !== 0) score += 0x100;
  score += (768 - threat) << 9;
  if (!factory && canRepairAt(a.t, a.u, idx)) score += 0x80000;
  if (threat < 20) score += 0x200000;
  return score;
}

/**
 * FindAttackTile: the best of the target's four sides to strike from (up,
 * left, right, down). On ties the original keeps the first side on an odd
 * frame and takes the later one on an even frame; the unit's tie bit stands
 * for the frame (Actor.laterOnTies). With `stop` (AiUnit_FindStandTileNextTo)
 * the side must also be one the transport may stop on. -1 when no side will do.
 */
export function findAttackTile(a: Actor, target: number, stop?: (idx: number) => boolean): number {
  let best = -1;
  let bestScore = -1;
  for (const n of neighbours(a.t, target)) {
    if (stop && !stop(n)) continue;
    const score = scoreAttackFrom(a, n);
    if (score < 0) continue;
    if (score > bestScore || (score === bestScore && a.laterOnTies)) {
      best = n;
      bestScore = score;
    }
  }
  return best;
}

/** The factory kind that serves the unit's class (gUnitSupplyKind). */
function servedBy(a: Actor, terrain: TerrainId): boolean {
  const c = a.st.unitClass;
  if (terrain === 'base') return c === 'foot' || c === 'directVehicle' || c === 'indirectVehicle';
  if (terrain === 'airport') return c === 'plane' || c === 'copter';
  return terrain === 'port' && c === 'navy';
}

/** An own unit of `types` that has not acted, other than the actor, within `range` of `idx`. */
function readyOwnWithin(a: Actor, idx: number, range: number, types: (u: Unit) => boolean): boolean {
  const { s } = a.t;
  return s.units.some((u) => u.id !== a.u.id && u.carriedBy === null && !u.done && sameTeam(s, u.owner, a.t.me) && types(u) && manhattan(a.t, idx, u.y * s.width + u.x) <= range);
}

/**
 * Ai_CanEndMoveAt: free tiles only; leave other armies' properties to nearby
 * foot soldiers, keep own factories free for building (unless servicing).
 */
export function canEndMoveAt(a: Actor, idx: number): boolean {
  const { s, rules } = a.t;
  // AI_ORDER_ANY_TILE: a unit holding its position may stand anywhere.
  if (a.order === 7) return true;
  if (occupant(a, idx)) return false;
  const tile = s.tiles[idx]!;
  if (!isProperty(tile.terrain)) return true;
  if (!ownTeam(a, idx)) {
    if (a.st.unitClass === 'foot') return true;
    if (readyOwnWithin(a, idx, 3, (u) => unitStats(rules, u.type).unitClass === 'foot')) return false;
    const landerMove = unitStats(rules, 'lander').move;
    return !(tile.terrain === 'port' && readyOwnWithin(a, idx, landerMove, (u) => u.type === 'lander' || u.type === 'blackBoat'));
  }
  if (!isFactory(tile.terrain)) return true;
  if (servedBy(a, tile.terrain) && a.step.servicing) return true;
  if (tile.terrain === 'port' && playerAt(s, a.t.me).funds >= (rules.units.battleship?.cost ?? Infinity)) return false;
  const nearBase = (range: number) => s.tiles.some((t, i) => t.terrain === 'base' && t.owner === a.t.me && manhattan(a.t, idx, i) <= range);
  if (a.u.type === 'lander') return nearBase(6);
  if (a.u.type === 'blackBoat') return nearBase(3);
  return false;
}

const sameMoveGroup = (a: Actor, u: Unit) => {
  const c = (x: string) => (x === 'navy' ? 'sea' : x === 'plane' || x === 'copter' ? 'air' : 'ground');
  return c(a.st.unitClass) !== 'air' && c(a.st.unitClass) === c(unitStats(a.t.rules, u.type).unitClass);
};

/**
 * Ai_IsTileNeededByAlly: (a) with a sea domain, a teammate waiting for a
 * boat stands on a shore next to the tile; (b) the tile is the last free
 * side the actor could reach around an enemy, and a stronger own direct unit
 * nearby has yet to strike: do not block it.
 */
export function neededByAlly(a: Actor, idx: number): boolean {
  const { s, rules } = a.t;
  const own = tileOf(a);
  if (a.t.ownSea) {
    const waiting = neighbours(a.t, idx).some((n) => {
      const u = occupant(a, n);
      const terrain = s.tiles[n]!.terrain;
      return !!u && (terrain === 'shoal' || terrain === 'port') && playerAt(s, u.owner).team === a.t.view.team && a.t.wishes.get(u.id) === 2;
    });
    if (waiting) return true;
  }
  for (const e of neighbours(a.t, idx)) {
    const enemy = enemyAt(a, e);
    if (!enemy) continue;
    const free = neighbours(a.t, e).filter((n) => reachCost(a, n) >= 0 && !occupant(a, n)).length;
    if (free !== 1) continue;
    const helper = s.units.some((u) => {
      if (u.id === a.u.id || u.carriedBy !== null || u.done || u.owner !== a.t.me) return false;
      if (a.t.stayed.has(u.id) && idx !== own) return false;
      const st = unitStats(rules, u.type);
      return st.minRange === 1 && st.unitClass !== 'foot' && sameMoveGroup(a, u) && manhattan(a.t, e, u.y * s.width + u.x) <= 4;
    });
    if (helper) return true;
  }
  return false;
}

/** AiTile_IsSafeStop: under the profile's danger limits and a tile the unit may end on. */
function isSafeStop(a: Actor, idx: number): boolean {
  if (!underLimits(a, idx) || !canEndMoveAt(a, idx)) return false;
  const tile = a.t.s.tiles[idx]!;
  // Armed land units keep off ports the enemy does not hold (boats load there).
  if (tile.terrain === 'port' && a.st.maxRange > 0 && a.st.unitClass !== 'navy' && !(tile.owner !== null && !ownTeam(a, idx))) return false;
  return !neededByAlly(a, idx);
}

/**
 * AiUnit_MoveTowardTile: among the safe stops in reach, the one cheapest to
 * walk to the destination from, then the least dangerous, then the one on
 * the destination's diagonals; the later tile wins full ties. Null when no
 * tile is safe.
 */
export function moveTowardTile(a: Actor, target: number): Outcome {
  const { t } = a;
  const scratch = fillMoves(t, a.u, target, WHOLE_MAP, false);
  const own = tileOf(a);
  const tx = target % t.s.width;
  const ty = Math.floor(target / t.s.width);
  let best = isSafeStop(a, own) ? own : -1;
  let bestCost = best === own ? scratch[own]! : 0x7fff;
  let bestDanger = 768;
  let bestGap = 0;
  for (const idx of reachable(a)) {
    const cost = scratch[idx]!;
    if (cost > bestCost || !isSafeStop(a, idx)) continue;
    const d = danger(a, idx);
    const gap = Math.abs(Math.abs(tx - (idx % t.s.width)) - Math.abs(ty - Math.floor(idx / t.s.width)));
    if (cost === bestCost && (d > bestDanger || (d === bestDanger && gap > bestGap))) continue;
    best = idx;
    bestCost = cost;
    bestDanger = d;
    bestGap = gap;
  }
  return best < 0 ? null : perform(a, best, { type: 'wait' });
}

/** Free tiles in reach the unit may end on and no ally needs. */
const restingTile = (a: Actor, idx: number) => !occupant(a, idx) && !neededByAlly(a, idx) && canEndMoveAt(a, idx);

/** AiUnit_MoveToSafestTile: least danger, then most stars (unless ignored), then cheapest; later wins ties. */
export function moveToSafestTile(a: Actor): Outcome {
  let best = -1;
  let key = [Infinity, -Infinity, Infinity];
  for (const idx of reachable(a)) {
    if (!restingTile(a, idx)) continue;
    const k = [danger(a, idx), a.step.ignoreTerrain ? 0 : stars(a, idx), reachCost(a, idx)];
    if (k[0]! > key[0]! || (k[0] === key[0] && (k[1]! < key[1]! || (k[1] === key[1] && k[2]! > key[2]!)))) continue;
    best = idx;
    key = k;
  }
  return best < 0 ? null : perform(a, best, { type: 'wait' });
}

/** AiUnit_NeedsService: hurt (90 HP or less), or an air or sea unit under half fuel. */
function needsService(a: Actor): boolean {
  const c = a.st.unitClass;
  return a.u.hp <= 90 || ((c === 'plane' || c === 'copter' || c === 'navy') && a.u.fuel < a.st.fuel / 2);
}

/**
 * AiUnit_RetreatToRepair / AiUnit_RetreatTowardSite: onto the least
 * dangerous repair property reachable this turn, then the nearest (to the
 * unit, or to its order's site); later wins ties.
 */
export function retreatToRepair(a: Actor, site?: () => number): Outcome {
  if (!needsService(a)) return null;
  // The order's site is only looked for once the unit needs repairs (an escort's search claims its soldier).
  const toSite = site === undefined ? null : fillMoves(a.t, a.u, site(), WHOLE_MAP, false);
  let best = -1;
  let key = [Infinity, Infinity];
  for (const idx of reachable(a)) {
    if (!canRepairAt(a.t, a.u, idx) || !restingTile(a, idx)) continue;
    const far = toSite ? (toSite[idx]! < 0 ? WHOLE_MAP : toSite[idx]!) : reachCost(a, idx);
    const k = [danger(a, idx), far];
    if (k[0]! > key[0]! || (k[0] === key[0] && k[1]! > key[1]!)) continue;
    best = idx;
    key = k;
  }
  return best < 0 ? null : perform(a, best, { type: 'wait' });
}

/** AiUnit_WaitInPlace: a repair tile in reach, else the safest tile, else stay. */
export function waitInPlace(a: Actor): Outcome {
  a.step.ignoreTerrain = true;
  const o = retreatToRepair(a) ?? moveToSafestTile(a);
  if (o) return o;
  a.t.stayed.add(a.u.id);
  return STAY;
}
