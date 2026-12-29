import { canSeeUnit, inBounds, sameTeam, tileIndex, tileMoveCost, type Unit } from '@awm/engine';
import { type Turn } from './context.js';

/**
 * Move-cost floods over the whole map (the range_map routines): from a unit
 * or from a destination, over one turn or several. Values fit the original's
 * s8 maps: costs are capped at `cap` (110 = "whole map"), -1 is unreached.
 */

/**
 * What the floods read of a decision: the board, what the team sees, and the per-decision caches (the GBA port shares
 * them). `allUnits`: the computer's unit map holds the units the team does not see too (AW1's, gba/context.ts).
 */
export type FloodTurn = Pick<Turn, 's' | 'rules' | 'view' | 'moveCosts' | 'seen'> & { allUnits?: boolean };

/** Shoal or port: where boats meet land units (Dual Strike's ai_sea_units.c; GBA sub_0805ACFC, codes 13 and 11). */
export const isShore = (t: Pick<FloodTurn, 's'>, idx: number) => t.s.tiles[idx]!.terrain === 'shoal' || t.s.tiles[idx]!.terrain === 'port';

/** RangeMap_FillMoves' search limit: "no limit" for maps up to 50x50. */
export const WHOLE_MAP = 110;

const DIRS: readonly [number, number][] = [
  [0, -1],
  [-1, 0],
  [1, 0],
  [0, 1],
];

/**
 * The cost of entering each tile for `mover`'s owner and type, worked out
 * once per decision: the floods ask for it on every edge, and a turn's
 * replay floods the map many times (measured with the visible units below:
 * an Impossible turn on Dual Strike's map 15 went from ~975 to ~545 ms a
 * move, see docs/PLAN.md).
 */
function moveCosts(t: FloodTurn, mover: Unit): Int16Array {
  const key = `${mover.owner}:${mover.type}`;
  let costs = t.moveCosts.get(key);
  if (!costs) {
    const { s } = t;
    costs = new Int16Array(s.width * s.height);
    for (let i = 0; i < costs.length; i++) costs[i] = tileMoveCost(s, t.rules, mover, i % s.width, Math.floor(i / s.width));
    t.moveCosts.set(key, costs);
  }
  return costs;
}

/** The unit the team sees on each tile (any unit with `allUnits`), indexed once per decision (visibleUnitAt for every tile). */
function seenUnits(t: FloodTurn): (Unit | undefined)[] {
  if (!t.seen) {
    const seen: (Unit | undefined)[] = new Array(t.s.width * t.s.height);
    for (const u of t.s.units) {
      const i = tileIndex(t.s, u.x, u.y);
      if (u.carriedBy === null && seen[i] === undefined) seen[i] = u;
    }
    if (!t.allUnits) for (let i = 0; i < seen.length; i++) if (seen[i] && !canSeeUnit(t.s, t.view.vis, t.view.team, seen[i]!)) seen[i] = undefined;
    t.seen = seen;
  }
  return t.seen;
}

/** An enemy of `mover` on the unit map of the tile (see `seenUnits`): it stops the walk. */
function blocks(t: FloodTurn, mover: Unit, idx: number): boolean {
  const o = seenUnits(t)[idx];
  return !!o && o.id !== mover.id && !sameTeam(t.s, o.owner, mover.owner);
}

/**
 * RangeMap_FillMoves(x, y, type, cap, block): cost for `mover` to walk from
 * `origin` to every tile. With `block`, enemy units the team sees stop the
 * walk (the original's arg4 = 1; the AI does not see through fog here, but
 * for AW1's computer, see `FloodTurn.allUnits`).
 */
export function fillMoves(t: FloodTurn, mover: Unit, origin: number, cap: number, block: boolean): Int16Array {
  const { s } = t;
  const out = new Int16Array(s.width * s.height).fill(-1);
  const costs = moveCosts(t, mover);
  out[origin] = 0;
  const buckets: number[][] = [[origin]];
  for (let c = 0; c < buckets.length; c++) {
    for (const idx of buckets[c] ?? []) {
      if (out[idx] !== c) continue;
      const x = idx % s.width;
      const y = Math.floor(idx / s.width);
      for (const [dx, dy] of DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        if (!inBounds(s, nx, ny)) continue;
        const n = tileIndex(s, nx, ny);
        const step = costs[n]!;
        if (step <= 0 || c + step > cap) continue;
        if (out[n]! >= 0 && out[n]! <= c + step) continue;
        if (block && blocks(t, mover, n)) continue;
        out[n] = c + step;
        (buckets[c + step] ??= []).push(n);
      }
    }
  }
  return out;
}

interface TurnsMap {
  /** Turns needed to reach the tile (0 for the start), -1 unreached (rangeScratch). */
  turns: Int16Array;
  /** Cumulative cost, movement left unused at each turn's end included (rangeMap). */
  cost: Int16Array;
}

/**
 * RangeMap_FillMovesOverTurns: a walk where a step that does not fit in the
 * current turn starts the next one, and the movement left is lost.
 */
export function fillOverTurns(t: Turn, mover: Unit, move: number, cap: number): TurnsMap {
  const { s } = t;
  const n = s.width * s.height;
  const turns = new Int16Array(n).fill(-1);
  const cost = new Int16Array(n).fill(-1);
  const origin = tileIndex(s, mover.x, mover.y);
  const costs = moveCosts(t, mover);
  turns[origin] = 0;
  cost[origin] = 0;
  const buckets: number[][] = [[origin]];
  for (let c = 0; c < buckets.length; c++) {
    for (const idx of buckets[c] ?? []) {
      if (cost[idx] !== c) continue;
      const x = idx % s.width;
      const y = Math.floor(idx / s.width);
      for (const [dx, dy] of DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        if (!inBounds(s, nx, ny)) continue;
        const k = tileIndex(s, nx, ny);
        const step = costs[k]!;
        if (step <= 0 || step > move) continue;
        let turn = Math.max(1, turns[idx]!);
        let next = c + step;
        // The step overflows this turn: it starts the next one from the turn's end.
        if (move * turn < next) {
          next = move * turn + step;
          turn++;
        }
        if (next > cap) continue;
        if (cost[k]! >= 0 && cost[k]! <= next) continue;
        if (blocks(t, mover, k)) continue;
        cost[k] = next;
        turns[k] = turn;
        (buckets[next] ??= []).push(k);
      }
    }
  }
  return { turns, cost };
}

/** RangeMap_MarkAdjacentTiles: tiles next to the reach, outside it ("attackable from a reachable tile"). */
export function ringAround(t: FloodTurn, reach: Iterable<number>): Set<number> {
  const { s } = t;
  const inside = new Set(reach);
  const out = new Set<number>();
  for (const idx of inside) {
    const x = idx % s.width;
    const y = Math.floor(idx / s.width);
    for (const [dx, dy] of DIRS) {
      if (!inBounds(s, x + dx, y + dy)) continue;
      const n = tileIndex(s, x + dx, y + dy);
      if (!inside.has(n)) out.add(n);
    }
  }
  return out;
}

/** The up to four neighbours of a tile, in the original's box order (up, left, right, down). */
export function neighbours(t: FloodTurn, idx: number): number[] {
  const { s } = t;
  const x = idx % s.width;
  const y = Math.floor(idx / s.width);
  const out: number[] = [];
  for (const [dx, dy] of DIRS) if (inBounds(s, x + dx, y + dy)) out.push(tileIndex(s, x + dx, y + dy));
  return out;
}

export const manhattan = (t: FloodTurn, a: number, b: number) =>
  Math.abs((a % t.s.width) - (b % t.s.width)) + Math.abs(Math.floor(a / t.s.width) - Math.floor(b / t.s.width));
