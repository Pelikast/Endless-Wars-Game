import { inBounds, sameTeam, tileIndex, tileMoveCost, type Unit } from '@awm/engine';
import { visibleUnitAt } from '../options.js';
import { type Turn } from './context.js';

/**
 * Move-cost floods over the whole map (the range_map routines): from a unit
 * or from a destination, over one turn or several. Values fit the original's
 * s8 maps: costs are capped at `cap` (110 = "whole map"), -1 is unreached.
 */

/** RangeMap_FillMoves' search limit: "no limit" for maps up to 50x50. */
export const WHOLE_MAP = 110;

const DIRS: readonly [number, number][] = [
  [0, -1],
  [-1, 0],
  [1, 0],
  [0, 1],
];

/**
 * RangeMap_FillMoves(x, y, type, cap, block): cost for `mover` to walk from
 * `origin` to every tile. With `block`, enemy units the team sees stop the
 * walk (the original's arg4 = 1; the AI does not see through fog here).
 */
export function fillMoves(t: Turn, mover: Unit, origin: number, cap: number, block: boolean): Int16Array {
  const { s } = t;
  const out = new Int16Array(s.width * s.height).fill(-1);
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
        const step = tileMoveCost(s, t.rules, mover, nx, ny);
        if (step <= 0 || c + step > cap) continue;
        const n = tileIndex(s, nx, ny);
        if (out[n]! >= 0 && out[n]! <= c + step) continue;
        if (block) {
          const o = visibleUnitAt(s, t.view, nx, ny, mover.id);
          if (o && !sameTeam(s, o.owner, mover.owner)) continue;
        }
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
        const step = tileMoveCost(s, t.rules, mover, nx, ny);
        if (step <= 0 || step > move) continue;
        let turn = Math.max(1, turns[idx]!);
        let next = c + step;
        // The step overflows this turn: it starts the next one from the turn's end.
        if (move * turn < next) {
          next = move * turn + step;
          turn++;
        }
        if (next > cap) continue;
        const k = tileIndex(s, nx, ny);
        if (cost[k]! >= 0 && cost[k]! <= next) continue;
        const o = visibleUnitAt(s, t.view, nx, ny, mover.id);
        if (o && !sameTeam(s, o.owner, mover.owner)) continue;
        cost[k] = next;
        turns[k] = turn;
        (buckets[next] ??= []).push(k);
      }
    }
  }
  return { turns, cost };
}

/** RangeMap_MarkAdjacentTiles: tiles next to the reach, outside it ("attackable from a reachable tile"). */
export function ringAround(t: Turn, reach: Iterable<number>): Set<number> {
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
export function neighbours(t: Turn, idx: number): number[] {
  const { s } = t;
  const x = idx % s.width;
  const y = Math.floor(idx / s.width);
  const out: number[] = [];
  for (const [dx, dy] of DIRS) if (inBounds(s, x + dx, y + dy)) out.push(tileIndex(s, x + dx, y + dy));
  return out;
}

export const manhattan = (t: Turn, a: number, b: number) =>
  Math.abs((a % t.s.width) - (b % t.s.width)) + Math.abs(Math.floor(a / t.s.width) - Math.floor(b / t.s.width));
