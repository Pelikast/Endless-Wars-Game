import { moveCost, type Ruleset } from './rules.js';
import { inBounds, tileIndex, type GameState, type Unit } from './state.js';
import { activeBlock, fuelRate, movePoints, sameTeam, unitStats } from './query.js';

export interface Reach {
  /** Movement points spent to reach the tile. */
  cost: number;
  /** Previous tile index on the cheapest path, -1 at the start. */
  prev: number;
}

const DIRS: readonly [number, number][] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

export function tileMoveCost(s: GameState, rules: Ruleset, unit: Unit, x: number, y: number): number {
  const stats = unitStats(rules, unit.type);
  const tile = s.tiles[tileIndex(s, x, y)]!;
  const block = activeBlock(s, unit.owner);
  const chart = block.weatherCharts?.[s.weather] ?? block.moveChart;
  return moveCost(rules, chart, s.weather, stats.moveType, tile.terrain);
}

/** Movement points a unit may spend: its move, capped by the fuel it has at the current fuel rate. */
export function moveBudget(s: GameState, rules: Ruleset, unit: Unit): number {
  // Unit_GetFuelUsed: Oozium burns no fuel.
  if (unit.type === 'oozium') return movePoints(s, rules, unit);
  return Math.min(movePoints(s, rules, unit), Math.floor(unit.fuel / fuelRate(s, rules, unit.owner)));
}

/**
 * Tiles a unit can reach this turn, by Dijkstra over movement cost, capped by
 * its movement points and its fuel. Enemy units block; allied units can be
 * passed through. `visible` (fog) decides which enemies the mover knows of:
 * unseen enemies are ignored here and trap the unit when the move runs.
 */
export function reachableTiles(
  s: GameState,
  rules: Ruleset,
  unit: Unit,
  visible?: (x: number, y: number) => boolean,
): Map<number, Reach> {
  const budget = moveBudget(s, rules, unit);
  const engulfs = unit.type === 'oozium';
  const out = new Map<number, Reach>();
  const start = tileIndex(s, unit.x, unit.y);
  out.set(start, { cost: 0, prev: -1 });
  // Small grids (max 50x50): a simple bucket queue by cost is enough.
  const buckets: number[][] = [[start]];
  for (let c = 0; c < buckets.length; c++) {
    const bucket = buckets[c];
    if (!bucket) continue;
    for (const idx of bucket) {
      if (out.get(idx)!.cost !== c) continue;
      const x = idx % s.width;
      const y = Math.floor(idx / s.width);
      for (const [dx, dy] of DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        if (!inBounds(s, nx, ny)) continue;
        const step = tileMoveCost(s, rules, unit, nx, ny);
        if (step <= 0) continue;
        const nc = c + step;
        if (nc > budget) continue;
        const occupant = s.units.find((u) => u.x === nx && u.y === ny && u.carriedBy === null);
        if (occupant && !engulfs && !sameTeam(s, occupant.owner, unit.owner) && (!visible || visible(nx, ny))) continue;
        const nIdx = tileIndex(s, nx, ny);
        const prev = out.get(nIdx);
        if (prev && prev.cost <= nc) continue;
        out.set(nIdx, { cost: nc, prev: idx });
        (buckets[nc] ??= []).push(nIdx);
      }
    }
  }
  return out;
}

/** Rebuilds the tile path (start excluded) to `dest` from a reach map. */
export function pathTo(s: GameState, reach: Map<number, Reach>, dest: number): [number, number][] {
  const path: [number, number][] = [];
  let cur = dest;
  while (cur !== -1) {
    const r = reach.get(cur);
    if (!r) return [];
    if (r.prev !== -1) path.push([cur % s.width, Math.floor(cur / s.width)]);
    cur = r.prev;
  }
  return path.reverse();
}

export interface PathCheck {
  ok: boolean;
  /** Tiles actually walked; shorter than the path when a hidden enemy traps the unit. */
  walked: [number, number][];
  cost: number;
  trapped: boolean;
}

/**
 * Validates a path chosen by the player (adjacent steps, passable, within
 * budget, no visible enemy in the way) and walks it, stopping in front of a
 * hidden enemy as the games do.
 */
export function walkPath(s: GameState, rules: Ruleset, unit: Unit, path: [number, number][]): PathCheck {
  const budget = moveBudget(s, rules, unit);
  let x = unit.x;
  let y = unit.y;
  let cost = 0;
  const walked: [number, number][] = [];
  for (const [nx, ny] of path) {
    if (Math.abs(nx - x) + Math.abs(ny - y) !== 1 || !inBounds(s, nx, ny)) return { ok: false, walked, cost, trapped: false };
    const step = tileMoveCost(s, rules, unit, nx, ny);
    if (step <= 0) return { ok: false, walked, cost, trapped: false };
    const occupant = s.units.find((u) => u.x === nx && u.y === ny && u.carriedBy === null);
    // UnitPath_StopAtEnemy: Oozium moves onto enemy units.
    if (occupant && unit.type !== 'oozium' && !sameTeam(s, occupant.owner, unit.owner)) {
      // The client only sends paths through tiles it believed empty, so an
      // enemy here was hidden in fog: the move stops on the previous tile.
      return { ok: true, walked, cost, trapped: true };
    }
    cost += step;
    if (cost > budget) return { ok: false, walked, cost, trapped: false };
    walked.push([nx, ny]);
    x = nx;
    y = ny;
  }
  return { ok: true, walked, cost, trapped: false };
}
