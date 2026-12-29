import { fixesBug, isProperty, playerAt, sameTeam, tileIndex, type TerrainId, type Then, type Unit, type UnitTypeId } from '@awm/engine';
import { STAY, type Outcome } from '../ds/context.js';
import { fillMoves, ringAround } from '../ds/range.js';
import { isShip, mapUnit, planMove, searchClass, starValue, tileOf, type Actor, type GbaGame, type Turn } from './context.js';
import { threatened } from './threat.js';

/**
 * Moving toward a goal, where a unit may stop, the end step and the escape
 * (docs/research/gba-ai/modes.md §§ 2-4). A routine returns a plan (the
 * unit acts), STAY (its evaluation ends without an action: a wait on its
 * own tile, sub_0805D648's early longjmp) or null (the caller goes on).
 */

/** The radius of the search and goal floods (sub_08058F30: always 120 in AW2, modes.md § 1). */
export const SEARCH_RADIUS = 120;
/** A goal flood's value for an unreached tile, read unsigned (0xFF). */
const UNREACHED = 255;

/** The value of the ring sub_0801FD9C(0x79) marks around a flood. */
export const RING = 0x79;

/** A flood of radius 120 from `origin` with the mover's costs (gUnknown_030013EC; `block`: stopped by enemies) and the ring around it. */
export function floodRing(t: Turn, mover: Unit, origin: number, block: boolean): Int16Array {
  const plane = fillMoves(t, mover, origin, SEARCH_RADIUS, block);
  const inside: number[] = [];
  plane.forEach((v, i) => {
    if (v >= 0) inside.push(i);
  });
  for (const i of ringAround(t, inside)) plane[i] = RING;
  return plane;
}

/**
 * Own properties any unit may hold and a guard keeps (factory class 0: AW2 gUnknown_085767B8, AW1 0x083B7BC0, both by
 * terrain code): city, HQ and lab (a com tower is drawn as a city), and in AW1 the airport too.
 */
export const CLASS_ZERO: Record<GbaGame, ReadonlySet<TerrainId>> = {
  aw2: new Set(['city', 'hq', 'lab', 'comTower']),
  aw1: new Set(['city', 'hq', 'lab', 'comTower', 'airport']),
};

/**
 * Enemy types a Sub ignores when it decides to dive in clear weather (AW2
 * sub_0805D648: Artillery, Rockets, Bomber, Battleship, Cruiser, Sub); AW1
 * (0x08064488) counts every enemy.
 */
const DIVE_IGNORES: ReadonlySet<UnitTypeId> = new Set(['artillery', 'rockets', 'bomber', 'battleship', 'cruiser', 'sub']);

/**
 * sub_0805D648 (AW1 0x08064488) turns a Sub's wait at `dest` into a dive
 * (action 0x0B, AW1 0x0A) when a unit of another team stands within 9 tiles
 * of it (AW1 6), and the wait of a dived Sub into a surface (0x0C, AW1 0x0B)
 * whatever stands near: the original's dived Subs come up whenever they only
 * wait. Both are actions, even on the Sub's own tile.
 */
function subWait(a: Actor, dest: number): Then | null {
  if (a.u.dived) return { type: 'surface' };
  const { s } = a.t;
  const radius = a.t.game === 'aw1' ? 6 : 9;
  const x = dest % s.width;
  const y = Math.floor(dest / s.width);
  const near = s.units.some(
    (o) =>
      o.carriedBy === null &&
      o.id !== a.u.id &&
      !sameTeam(s, o.owner, a.t.me) &&
      Math.abs(o.x - x) + Math.abs(o.y - y) <= radius &&
      (a.t.game === 'aw1' || a.t.fog || !DIVE_IGNORES.has(o.type)),
  );
  return near ? { type: 'dive' } : null;
}

/** sub_0805D648(x, y, 2): a wait elsewhere is an action; on the unit's own tile it is none (a Sub may dive or surface instead). */
export function waitAt(a: Actor, dest: number): Outcome {
  const then = a.u.type === 'sub' ? subWait(a, dest) : null;
  if (then) return { dest, then };
  return dest === tileOf(a) ? STAY : { dest, then: { type: 'wait' } };
}

/**
 * An order aimed at the tile of a listed unit which may be a phantom (`readsCarried`): the cartridge's action goes to
 * whatever stands there on the unit map. An empty tile leaves the move only; a unit the action cannot take leaves the
 * actor where it is. `takes` is asked once, for a unit that is there: the boarding's reserves its place (ride.ts).
 */
export function orderOnto(a: Actor, listed: Unit, type: 'join' | 'load', takes: (there: Unit) => boolean): Outcome {
  const dest = tileIndex(a.t.s, listed.x, listed.y);
  const there = listed.carriedBy === null ? listed : mapUnit(a, dest);
  if (!there) return waitAt(a, dest);
  return takes(there) ? { dest, then: { type } } : STAY;
}

/** sub_08058224 (AW1 0x0805F1F8): how far a unit goes this turn, its move (planMove) or its fuel if lower. */
export const moveLimit = (a: Actor) => Math.min(planMove(a.t, a.u), a.u.fuel);

/** sub_0805C988: the row or the column of a standing Black Hole laser. */
function onLaserLine(t: Turn, idx: number): boolean {
  const x = idx % t.s.width;
  const y = Math.floor(idx / t.s.width);
  return t.s.structures.some((st) => st.type === 'laser' && !st.destroyed && (st.x === x || st.y === y));
}

/** sub_0805A8C0: within two tiles (a 5 × 5 square) of the HQ of an enemy army still in the game. */
function nearEnemyHq(t: Turn, idx: number): boolean {
  const { s } = t;
  const x = idx % s.width;
  const y = Math.floor(idx / s.width);
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const tile = s.tiles[tileIndex(s, x + dx, y + dy)];
      if (x + dx < 0 || x + dx >= s.width || !tile || tile.terrain !== 'hq' || tile.owner === null) continue;
      const owner = playerAt(s, tile.owner);
      if (owner.team !== playerAt(s, t.me).team && !owner.defeated) return true;
    }
  }
  return false;
}

/** sub_08059674: may the actor end its move on this tile? (modes.md § 3) */
export function canStop(a: Actor, idx: number): boolean {
  const { s } = a.t;
  if (mapUnit(a, idx) || onLaserLine(a.t, idx)) return false;
  const tile = s.tiles[idx]!;
  if (tile.terrain === 'silo') return false;
  if (!isProperty(tile.terrain)) return true;
  if (tile.owner === null) return false;
  if (tile.owner !== a.u.owner) return a.cls === 'foot' || nearEnemyHq(a.t, idx);
  if (CLASS_ZERO[a.t.game].has(tile.terrain)) return true;
  // The other own properties hold the units whose class their table value names (0x0806049C, AW2 0x08059674, against
  // the unit's class: 2 land, 4 air, 6 sea). AW2 gives the airport 4 and the port 6; AW1's table gives the port 1, a
  // class no unit has, so its ships (a Lander on its own port included) must move off it, and the base 1 in both.
  // An AW1 game with this fixed (`ownPort`) reads the table as AW2's.
  const cls = searchClass(a.st);
  const holdsItsClass = a.t.game === 'aw2' || fixesBug(s, 'ownPort');
  return (holdsItsClass && ((tile.terrain === 'airport' && cls === 'air') || (tile.terrain === 'port' && cls === 'sea'))) || a.serviceMove;
}

/** Reachable tiles in row-major order (the original scans the map by rows). */
const reachable = (a: Actor) => [...a.moves.reach].sort((x, y) => x[0] - y[0]);

/**
 * The bound of a scan from the actor's own tile. AW1 reads its distance map as s8 (MoveUnitTowardCell 0x08060044,
 * MoveUnitAlongDistanceMap): a tile out of the goal's reach is -1 there, which no tile passes (the tiles are read u8).
 */
function ownBound(a: Actor, dist: (idx: number) => number): number {
  const d = dist(tileOf(a));
  return a.t.game === 'aw1' && d === UNREACHED ? -1 : d;
}

/** The scan of sub_080591E4 / sub_08059464 over a goal distance plane, from bound `best` (modes.md § 2 step 5); `ports`: may stop on one. */
function scanToward(a: Actor, dist: (idx: number) => number, best: number, ports: boolean): number {
  const careful = a.row.careful >= a.roll;
  const reachedOnly = a.t.game === 'aw1' && fixesBug(a.t.s, 'threatEdge');
  let found = -1;
  for (const [idx] of reachable(a)) {
    const d = dist(idx);
    if (d > best || (reachedOnly && d === UNREACHED) || (careful && threatened(a, idx)) || !canStop(a, idx)) continue;
    if (!ports && a.t.s.tiles[idx]!.terrain === 'port') continue;
    found = idx;
    // The quirk of careful 100: an unreached tile (0xFF) passes against 0x7FFF, then reads back as −1 and nothing else wins
    // (AW1's game may have it fixed: `threatEdge`).
    best = d === UNREACHED ? -1 : d;
  }
  return found;
}

/** What follows a move that found no tile: in a service move the escape (when `row[1] > roll`) and the end step; else the caller goes on. */
function noTile(a: Actor): Outcome {
  if (!a.serviceMove) return null;
  return (a.row.careful > a.roll ? escape(a) : null) ?? endStep(a);
}

/** sub_080591E4: toward `goal` by the unit's own movement costs (radius 120, not stopped by enemies). */
export function moveToward(a: Actor, goal: number): Outcome {
  const { s } = a.t;
  const plane = fillMoves(a.t, { ...a.u, x: goal % s.width, y: Math.floor(goal / s.width) }, goal, SEARCH_RADIUS, false);
  const dist = (idx: number) => (plane[idx]! < 0 ? UNREACHED : plane[idx]!);
  // Ports are left to the ships.
  const found = scanToward(a, dist, a.row.careful === 100 ? 0x7fff : ownBound(a, dist), isShip(a.st));
  return found >= 0 ? waitAt(a, found) : noTile(a);
}

/** sub_08059464: the scan of a goal plane the caller prepared, the bound always the current tile's distance; AW1's stops on no port, ships included. */
function moveByPlane(a: Actor, dist: (idx: number) => number): Outcome {
  const found = scanToward(a, dist, ownBound(a, dist), isShip(a.st) && a.t.game === 'aw2');
  return found >= 0 ? waitAt(a, found) : noTile(a);
}

/** sub_08059464 after a plain-distance flood from `goal` (the Fighter flood, cost 1 everywhere). */
export function movePlain(a: Actor, goal: number): Outcome {
  const w = a.t.s.width;
  return moveByPlane(a, (idx) => Math.abs((idx % w) - (goal % w)) + Math.abs(Math.floor(idx / w) - Math.floor(goal / w)));
}

/** sub_08059464 after a flood from `goal` with the unit's own costs (radius 120, not stopped by enemies): the empty Lander's way home (sub_0805E2AC). */
export function moveByFlood(a: Actor, goal: number): Outcome {
  const { s } = a.t;
  const plane = fillMoves(a.t, { ...a.u, x: goal % s.width, y: Math.floor(goal / s.width) }, goal, SEARCH_RADIUS, false);
  return moveByPlane(a, (idx) => (plane[idx]! < 0 ? UNREACHED : plane[idx]!));
}

/**
 * sub_0805F7B8, the end step (AW1 0x080661F4): a unit on a tile it may hold
 * stays; else it moves to the reachable tile with the most `stars × 10 + 20 −
 * cost` (air `20 − cost`), strictly better than 0. The mission-flag branch
 * (sub_0805F6D4, set by scripts not traced) is left out. Always ends the
 * evaluation.
 */
export function endStep(a: Actor): Outcome {
  if (canStop(a, tileOf(a))) return STAY;
  let best = 0;
  let dest = -1;
  for (const [idx, r] of reachable(a)) {
    const v = starValue(a, idx) + 20 - r.cost;
    if (v > best && canStop(a, idx)) {
      best = v;
      dest = idx;
    }
  }
  return dest >= 0 ? waitAt(a, dest) : STAY;
}

/**
 * sub_0805F914, the escape: from a threatened tile, the nearest tile out of
 * threat the unit may stop on (later tile on ties); none, outside a service
 * move, the tile it may stop on with the most stars (`≥`, later tile wins).
 */
export function escape(a: Actor): Outcome {
  if (!threatened(a, tileOf(a))) return null;
  let best = Infinity;
  let dest = -1;
  for (const [idx, r] of reachable(a)) {
    if (r.cost <= best && !threatened(a, idx) && canStop(a, idx)) {
      best = r.cost;
      dest = idx;
    }
  }
  if (dest < 0 && !a.serviceMove) {
    let stars = -1;
    for (const [idx] of reachable(a)) {
      const v = starValue(a, idx);
      if (v >= stars && canStop(a, idx)) {
        stars = v;
        dest = idx;
      }
    }
  }
  return dest >= 0 ? waitAt(a, dest) : null;
}
