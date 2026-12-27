import {
  actingVision,
  canSeeUnit,
  isProperty,
  movePoints,
  playerAt,
  sameTeam,
  tileMoveCost,
  unitStats,
  type GameState,
  type Ruleset,
  type TerrainId,
  type Unit,
  type UnitTypeId,
} from '@awm/engine';
import { isGround, phantom } from '../ds/kinds.js';
import { manhattan, neighbours, type FloodTurn } from '../ds/range.js';

/**
 * What the crossing planner knows of one decision: whether the enemy is out of
 * reach by land, the land areas of the map and what is left to do on each, and
 * the army's transports and stranded units. Everything is read again from the
 * board each time (the server replays from a checkpoint), in slot order, from
 * what the player sees.
 */

/** The transports the planner ferries with (a Black Boat only carries soldiers: left to the player). */
export type Ferry = 'lander' | 'tCopter';

export interface Area {
  /** An enemy headquarters, lab or base: everything landed there has something to fight. */
  contested: boolean;
  /** A property the team does not own: a soldier landed there has something to take. */
  open: boolean;
  /** An enemy land unit seen there: a vehicle landed there has something to fight. */
  manned: boolean;
  /** Holds one of the team's headquarters (bases, without any): never a landing target. */
  home: boolean;
}

export interface Operation extends FloodTurn {
  me: number;
  /** Land area of each tile as soldiers walk (-1: no soldier can stand there), and what each area holds. */
  areaOf: Int16Array;
  areas: Area[];
  /** The tiles of the enemy land units the army sees. */
  enemies: number[];
  /** fire.ts's maps, by target type. */
  fire: Map<UnitTypeId, Uint8Array>;
  /** Soldiers kept ashore for a property of their area the team does not own, one for each, the nearest first. */
  keptAshore: ReadonlySet<number>;
}

const HEADQUARTERS: ReadonlySet<TerrainId> = new Set(['hq', 'lab']);

/** A side's headquarters (and labs) and bases. */
function anchors(s: GameState, team: number, ours: boolean): { hqs: number[]; bases: number[] } {
  const out = { hqs: [] as number[], bases: [] as number[] };
  s.tiles.forEach((t, i) => {
    if (typeof t.owner !== 'number' || (playerAt(s, t.owner).team === team) !== ours) return;
    if (HEADQUARTERS.has(t.terrain)) out.hqs.push(i);
    else if (t.terrain === 'base') out.bases.push(i);
  });
  return out;
}

/** Connected tiles a soldier can walk, units ignored. */
function landAreas(t: FloodTurn): { areaOf: Int16Array; count: number } {
  const { s, rules } = t;
  const areaOf = new Int16Array(s.width * s.height).fill(-1);
  const walker = phantom(s.width, 'infantry', 0, s.current);
  const walkable = (i: number) => tileMoveCost(s, rules, walker, i % s.width, Math.floor(i / s.width)) > 0;
  let count = 0;
  for (let i = 0; i < areaOf.length; i++) {
    if (areaOf[i]! >= 0 || !walkable(i)) continue;
    const stack = [i];
    areaOf[i] = count;
    while (stack.length) {
      for (const next of neighbours(t, stack.pop()!)) {
        if (areaOf[next]! >= 0 || !walkable(next)) continue;
        areaOf[next] = count;
        stack.push(next);
      }
    }
    count++;
  }
  return { areaOf, count };
}

/** The properties that make an area the enemy's own ground. */
const STRONGHOLDS: ReadonlySet<TerrainId> = new Set(['hq', 'lab', 'base']);

/** What each area holds for the army: its properties and the enemy land units it sees. */
function surveyAreas(t: FloodTurn, areaOf: Int16Array, count: number, homes: number[], enemies: number[]): Area[] {
  const { s, view } = t;
  const areas: Area[] = Array.from({ length: count }, () => ({ contested: false, open: false, manned: false, home: false }));
  for (const i of homes) if (areaOf[i]! >= 0) areas[areaOf[i]!]!.home = true;
  for (const i of enemies) if (areaOf[i]! >= 0) areas[areaOf[i]!]!.manned = true;
  s.tiles.forEach((tile, i) => {
    const area = areas[areaOf[i]!];
    if (!area || !isProperty(tile.terrain)) return;
    const theirs = typeof tile.owner === 'number' && playerAt(s, tile.owner).team !== view.team;
    if (theirs || tile.owner === null) area.open = true;
    if (theirs && STRONGHOLDS.has(tile.terrain)) area.contested = true;
  });
  return areas;
}

/** The nearest soldier of its area for each property the team does not own, so the others may leave. */
function settlers(t: FloodTurn, me: number, areaOf: Int16Array): Set<number> {
  const { s, rules, view } = t;
  const soldiers = s.units.filter((u) => u.owner === me && u.carriedBy === null && unitStats(rules, u.type).captures === true);
  const kept = new Set<number>();
  s.tiles.forEach((tile, i) => {
    if (!isProperty(tile.terrain) || (typeof tile.owner === 'number' && playerAt(s, tile.owner).team === view.team)) return;
    let best: Unit | null = null;
    let gap = Infinity;
    for (const u of soldiers) {
      const d = Math.abs(u.x - (i % s.width)) + Math.abs(u.y - Math.floor(i / s.width));
      if (d >= gap || kept.has(u.id) || areaOf[u.y * s.width + u.x] !== areaOf[i]) continue;
      best = u;
      gap = d;
    }
    if (best) kept.add(best.id);
  });
  return kept;
}

/**
 * The crossing to plan this turn, or null on a map that needs none: the
 * army's headquarters and bases share a land area with an enemy's. An area
 * with an enemy headquarters and none of its own does not count: a base
 * captured over there does not join the two shores. A land map pays one walk
 * of the board.
 */
export function openOperation(s: GameState, rules: Ruleset): Operation | null {
  const me = s.current;
  const { team } = playerAt(s, me);
  const mine = anchors(s, team, true);
  const theirs = anchors(s, team, false);
  if (!mine.hqs.length && !mine.bases.length) return null;
  if (!theirs.hqs.length && !theirs.bases.length) return null;
  const view = { team, vis: actingVision(s, rules, me) };
  const flood: FloodTurn = { s, rules, view, moveCosts: new Map(), seen: null };
  const { areaOf, count } = landAreas(flood);
  const areasOf = (tiles: number[]) => new Set(tiles.map((i) => areaOf[i]!));
  const ourHqs = areasOf(mine.hqs);
  const theirHqs = areasOf(theirs.hqs);
  const ours = areasOf([...mine.hqs, ...mine.bases]);
  if ([...theirs.hqs, ...theirs.bases].some((i) => ours.has(areaOf[i]!) && (ourHqs.has(areaOf[i]!) || !theirHqs.has(areaOf[i]!)))) return null;
  const homes = mine.hqs.length ? mine.hqs : mine.bases;
  const seen = s.units.filter((u) => u.carriedBy === null && playerAt(s, u.owner).team !== team && isGround(rules, u.type) && canSeeUnit(s, view.vis, team, u));
  const enemyTiles = seen.map((u) => u.y * s.width + u.x);
  return {
    ...flood, me, areaOf, enemies: enemyTiles, fire: new Map(),
    areas: surveyAreas(flood, areaOf, count, homes, enemyTiles), keptAshore: settlers(flood, me, areaOf),
  };
}

export const tileOfUnit = (op: Operation, u: Unit) => u.y * op.s.width + u.x;
export const areaAt = (op: Operation, idx: number): Area | undefined => op.areas[op.areaOf[idx]!];
/** A property the army's team holds. */
export const ownsTile = (op: Operation, idx: number) => {
  const owner = op.s.tiles[idx]!.owner;
  return typeof owner === 'number' && sameTeam(op.s, owner, op.me);
};

/** Whether `tr` has a free place a unit of `type` may take. */
export const carries = (op: Operation, tr: Unit, type: UnitTypeId) => {
  const c = unitStats(op.rules, tr.type).carries;
  return !!c && tr.cargo.length < c.capacity && c.types.includes(type);
};

/** The army's transports, loaded first (they carry the landing), then in slot order. */
export function ferries(op: Operation): Unit[] {
  return op.s.units
    .filter((u) => u.owner === op.me && u.carriedBy === null && (u.type === 'lander' || u.type === 'tCopter'))
    .sort((a, b) => b.cargo.length - a.cargo.length);
}

/** Whether an area has work for a unit of `type` landed there. */
export function hasWork(op: Operation, idx: number, type: UnitTypeId): boolean {
  const area = areaAt(op, idx);
  if (!area) return false;
  return area.contested || (unitStats(op.rules, type).captures === true ? area.open : area.manned);
}

/**
 * A land unit with nothing left to do where it stands: not on the enemy's
 * ground, no property it is wanted for and no enemy of its area within two
 * moves. A capture under way keeps it.
 */
export function isStranded(op: Operation, u: Unit): boolean {
  if (u.owner !== op.me || u.carriedBy !== null || u.capture > 0 || !isGround(op.rules, u.type)) return false;
  const at = tileOfUnit(op, u);
  const area = areaAt(op, at);
  if (!area || area.contested || op.keptAshore.has(u.id)) return false;
  const near = 2 * movePoints(op.s, op.rules, u);
  return !op.enemies.some((i) => op.areaOf[i] === op.areaOf[at] && manhattan(op, i, at) <= near);
}

/** The stranded units, in slot order. */
export const stranded = (op: Operation): Unit[] => op.s.units.filter((u) => isStranded(op, u));
