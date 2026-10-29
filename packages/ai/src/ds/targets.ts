import { attackRange, inBounds, isProperty, sameTeam, tileIndex, unitStats, type Unit } from '@awm/engine';
import { isFootType, isSea } from './kinds.js';
import { roamsFar, takeable, tileOf, usableMovement, visibleEnemies, type Actor, type Outcome, type Turn } from './context.js';
import { fillMoves, manhattan, WHOLE_MAP } from './range.js';
import { bestDamage } from './score.js';
import { moveTowardTile } from './tiles.js';

/**
 * Where a unit with nothing to attack heads (ai_find_target.c): the
 * destination of its standing order, reached over several turns by
 * AiUnit_MoveTowardTile. Every search keeps the cheapest tile, the later
 * one on ties, as the original's `<=` compares do.
 */

/**
 * AiActingUnit_GetSearchMovement: the whole map, except for ground units of
 * an army with ships or ports, which look a few turns around them.
 */
export function searchMoveOf(t: Turn, u: Unit): number {
  const st = unitStats(t.rules, u.type);
  const c = st.unitClass;
  const ground = c === 'foot' || c === 'directVehicle' || c === 'indirectVehicle';
  if (!t.ownSea || !ground) return WHOLE_MAP;
  const factor = t.profile.flags[roamsFar(t, u, st) ? 7 : 6] ?? 4;
  return Math.min(WHOLE_MAP, (c === 'foot' ? 4 : usableMovement(t.s, t.rules, u)) * factor);
}

export const searchMove = (a: Actor) => searchMoveOf(a.t, a.u);

/** The search flood from the unit (no blocking), plus the rings its weapons reach (AiActingUnit_MarkAttackRange). */
interface Search {
  cost: Int16Array;
  /** Cost, or 111 + ring for tiles only within weapon range of the reach, -1 elsewhere. */
  marked: Int16Array;
}

function search(a: Actor): Search {
  const { t } = a;
  const cost = fillMoves(t, a.u, tileOf(a), searchMove(a), false);
  const marked = Int16Array.from(cost);
  const range = a.st.minRange > 1 ? attackRange(t.s, t.rules, a.u)[1] : 1;
  let front = [...cost.keys()].filter((i) => cost[i]! >= 0);
  for (let ring = 0; ring < range; ring++) {
    const next: number[] = [];
    for (const idx of front) {
      const x = idx % t.s.width;
      const y = Math.floor(idx / t.s.width);
      for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0], [0, 1]] as const) {
        if (!inBounds(t.s, x + dx, y + dy)) continue;
        const n = tileIndex(t.s, x + dx, y + dy);
        if (marked[n]! >= 0) continue;
        marked[n] = 111 + ring;
        next.push(n);
      }
    }
    front = next;
  }
  return { cost, marked };
}

/**
 * AiUnit_FindFiringTile: an indirect unit goes to the tile nearest the
 * target within its base range (cheapest on ties, later on full ties); a
 * direct unit goes to the target itself.
 */
function firingTile(a: Actor, target: number, s: Search): number | null {
  if (a.st.minRange <= 1) return target;
  const { t } = a;
  const tx = target % t.s.width;
  const ty = Math.floor(target / t.s.width);
  const max = a.st.maxRange;
  let best: number | null = null;
  let key = [Infinity, Infinity];
  for (let y = ty - max; y <= ty + max; y++) {
    for (let x = tx - max; x <= tx + max; x++) {
      const d = Math.abs(x - tx) + Math.abs(y - ty);
      if (!inBounds(t.s, x, y) || d < a.st.minRange || d > max) continue;
      const c = s.cost[tileIndex(t.s, x, y)]!;
      if (c < 0 || d > key[0]! || (d === key[0] && c > key[1]!)) continue;
      best = tileIndex(t.s, x, y);
      key = [d, c];
    }
  }
  return best;
}

/** Enemy units by player then slot, as the original walks them. */
const enemyUnits = (t: Turn): Unit[] => visibleEnemies(t).sort((x, y) => x.owner - y.owner);

/** AiUnit_FindEnemyTarget: the nearest enemy it hurts by half or more, else the nearest it hurts by a fifth. */
function enemyTarget(a: Actor, s: Search): number | null {
  const { t } = a;
  let strong: [number, number] | null = null;
  let weak: [number, number] | null = null;
  for (const e of enemyUnits(t)) {
    const idx = tileIndex(t.s, e.x, e.y);
    if (s.marked[idx]! < 0) continue;
    const score = bestDamage(t, a.u, e);
    if (score < 20) continue;
    let cost = s.marked[idx]!;
    if (a.u.type === 'cruiser' && e.type === 'sub') cost >>= 2;
    if (score >= 50) {
      if (!strong || cost <= strong[1]) strong = [idx, cost];
    } else if (!weak || cost <= weak[1]) weak = [idx, cost];
  }
  const pick = strong ?? weak;
  return pick ? firingTile(a, pick[0], s) : null;
}

/** The cheapest tile in the search among `tiles` (row-major), later on ties. */
function cheapest(s: Search, tiles: Iterable<number>): number | null {
  let best: number | null = null;
  let bestCost = Infinity;
  for (const idx of tiles) {
    const c = s.cost[idx]!;
    if (c >= 0 && c <= bestCost) {
      best = idx;
      bestCost = c;
    }
  }
  return best;
}

const tilesWhere = (t: Turn, keep: (idx: number) => boolean) => [...t.s.tiles.keys()].filter(keep);

/** Ai_FindNearestEnemyHqTile: players in order, then FindFiringTile. */
function enemyHq(a: Actor, s: Search): number | null {
  const { t } = a;
  const hqs = tilesWhere(t, (i) => t.s.tiles[i]!.terrain === 'hq' && t.s.tiles[i]!.owner !== null && !sameTeam(t.s, t.s.tiles[i]!.owner!, t.me));
  hqs.sort((x, y) => t.s.tiles[x]!.owner! - t.s.tiles[y]!.owner! || x - y);
  const hq = cheapest(s, hqs);
  return hq === null ? null : firingTile(a, hq, s);
}

/** Ai_HasEnemyWithinMoves(x, y, 1, 5): a visible enemy an infantry walk of 5 away. */
function enemyWithinMoves(a: Actor, idx: number): boolean {
  const { t } = a;
  const probe: Unit = { ...a.u, id: -1, type: 'infantry', x: idx % t.s.width, y: Math.floor(idx / t.s.width) };
  const near = fillMoves(t, probe, idx, 5, false);
  return enemyUnits(t).some((e) => near[tileIndex(t.s, e.x, e.y)]! >= 0);
}

const ownTile = (t: Turn, idx: number) => t.s.tiles[idx]!.owner !== null && sameTeam(t.s, t.s.tiles[idx]!.owner!, t.me);

/** Ai_FindCaptureSiteTile (order 3): a property to take that enemies threaten. */
function captureSite(a: Actor, s: Search): number | null {
  const { t } = a;
  return cheapest(s, tilesWhere(t, (i) => takeable(t, i) && s.cost[i]! >= 0 && enemyWithinMoves(a, i)));
}

/** Ai_FindNearestOwnPropertyTile (order 5): an own property with an enemy close; indirect units keep out of indirect fire. */
function ownPropertyUnderThreat(a: Actor, s: Search): number | null {
  const { t } = a;
  const indirect = a.st.minRange > 1;
  return cheapest(
    s,
    tilesWhere(t, (i) => isProperty(t.s.tiles[i]!.terrain) && ownTile(t, i) && s.cost[i]! >= 0 && (!indirect || a.threat.sum[i]! < a.prof.sumLimit) && enemyWithinMoves(a, i)),
  );
}

/** Ai_FindOwnHqTile (order 6). */
function ownHq(a: Actor): number | null {
  const { t } = a;
  return tilesWhere(t, (i) => t.s.tiles[i]!.terrain === 'hq' && t.s.tiles[i]!.owner === t.me)[0] ?? null;
}

/** AiUnit_MoveToEnemyProperty: the nearest property of another army. */
function enemyProperty(a: Actor, s: Search): number | null {
  const { t } = a;
  return cheapest(s, tilesWhere(t, (i) => isProperty(t.s.tiles[i]!.terrain) && t.s.tiles[i]!.owner !== null && !ownTile(t, i)));
}

/** The tile its map gives the unit (orders 8-10), or null. */
function mapTarget(a: Actor): number | null {
  const target = a.u.aiTarget;
  return target && inBounds(a.t.s, target.x, target.y) ? tileIndex(a.t.s, target.x, target.y) : null;
}

/** func_020a9f9c (orders 8, 10): the map's target when the search reaches it or a weapon ring of it, then AiUnit_FindFiringTile. */
function mapTargetFiring(a: Actor, s: Search): number | null {
  const target = mapTarget(a);
  return target === null || s.marked[target]! < 0 ? null : firingTile(a, target, s);
}

/** Ai_FindReachableAiTarget (order 9): the map's target when the unit can walk there at all (whole map, nothing blocks). */
function mapTargetReachable(a: Actor): number | null {
  const target = mapTarget(a);
  if (target === null) return null;
  return fillMoves(a.t, a.u, tileOf(a), WHOLE_MAP, false)[target]! >= 0 ? target : null;
}

type Destination = 'enemy' | 'enemyHq' | 'captureSite' | 'ownProperty' | 'ownHq' | 'enemyProperty' | 'mapTarget' | 'mapTargetFiring';

const FINDERS: Record<Destination, (a: Actor, s: Search) => number | null> = {
  enemy: enemyTarget,
  enemyHq,
  captureSite,
  ownProperty: ownPropertyUnderThreat,
  ownHq: (a) => ownHq(a),
  enemyProperty,
  mapTarget: (a) => mapTargetReachable(a),
  mapTargetFiring,
};

const searches = new WeakMap<Actor, Search>();

/** The search of an actor, shared by the steps of one routine. */
function searchOf(a: Actor): Search {
  let s = searches.get(a);
  if (!s) {
    s = search(a);
    searches.set(a, s);
  }
  return s;
}

/** The destination of a kind, or null. */
export function destination(a: Actor, kind: Destination): number | null {
  return FINDERS[kind](a, searchOf(a));
}

/** AiUnit_FindFiringTile for any target tile (map objects). */
export const firingTileFor = (a: Actor, target: number) => firingTile(a, target, searchOf(a));

/** A step that walks toward a destination of `kind` (AiUnit_MoveToEnemyTarget, func_020aac28...). */
export function headFor(a: Actor, kind: Destination): Outcome {
  const dest = destination(a, kind);
  return dest === null ? null : moveTowardTile(a, dest);
}

/** Whether some enemy army still has an HQ (func_0209dd7c). */
export const enemyHasHq = (t: Turn) => t.s.tiles.some((tile) => tile.terrain === 'hq' && tile.owner !== null && !sameTeam(t.s, tile.owner, t.me));

/**
 * AiTransport_PickFootUnit for an escort (order 4): the own foot soldier
 * cheapest to reach, one escort each; soldiers with no enemy within 5 tiles
 * count as far away. Later soldier on ties. Never for a ship. The soldier is
 * claimed (gAiTransportsSentToUnit) even when the caller only wanted a site.
 */
export function escortSite(a: Actor): number | null {
  const { t } = a;
  const { s, rules } = t;
  if (isSea(rules, a.u.type)) return null;
  const cost = fillMoves(t, a.u, tileOf(a), searchMove(a), false);
  const enemies = visibleEnemies(t);
  let best: number | null = null;
  let bestScore = Infinity;
  let bestId = -1;
  for (const u of s.units) {
    if (u.owner !== t.me || u.carriedBy !== null || !isFootType(u.type) || t.escorted.has(u.id)) continue;
    const at = u.y * s.width + u.x;
    if (cost[at]! < 0) continue;
    const lonely = !enemies.some((e) => manhattan(t, at, e.y * s.width + e.x) <= 5);
    const score = cost[at]! + (lonely ? 512 : 0);
    if (score <= bestScore) {
      best = at;
      bestScore = score;
      bestId = u.id;
    }
  }
  if (best !== null) t.escorted.add(bestId);
  return best;
}

/** The own HQ, if the army still has one (Player_HasHq). */
export const hasHq = (t: Turn) => t.s.tiles.some((tile) => tile.terrain === 'hq' && tile.owner === t.me);

/**
 * AiUnit_PickOrderSite: the site of the unit's order, where its retreats
 * lean (its own tile if none): an HQ rush without an enemy HQ and an HQ
 * guard without an HQ fall back as their routines do.
 */
export function orderSite(a: Actor): number {
  const { t } = a;
  let site: number | null;
  switch (a.order) {
    case 2:
      site = destination(a, enemyHasHq(t) ? 'enemyHq' : 'enemy');
      break;
    case 3:
      site = destination(a, 'captureSite');
      break;
    case 4:
      site = escortSite(a);
      break;
    case 5:
      site = destination(a, 'ownProperty');
      break;
    case 6:
      site = destination(a, hasHq(t) ? 'ownHq' : 'ownProperty');
      break;
    case 7:
      site = null;
      break;
    case 8:
    case 10:
      site = destination(a, 'mapTargetFiring');
      break;
    case 9:
      site = destination(a, 'mapTarget');
      break;
    default:
      site = destination(a, 'enemy');
  }
  return site ?? tileOf(a);
}
