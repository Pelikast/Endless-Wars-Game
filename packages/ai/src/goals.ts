import {
  attackRange,
  inBounds,
  pickWeapon,
  sameTeam,
  seamWeapon,
  shownHp,
  structureTargetTile,
  structureWeapon,
  tileIndex,
  tileMoveCost,
  unitStats,
  type Unit,
} from '@awm/engine';
import { canBoard, dist, movedTo } from './options.js';
import { capturable, propertyTiles, type Context } from './context.js';

/** Where each unit heads when it has nothing better to do, and move distances to it. */

const DIRS: readonly [number, number][] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

/**
 * Move points from every tile to the nearest goal for this unit's movement
 * type (Dijkstra from the goals, units ignored). Infinity: unreachable.
 */
export function distanceField(c: Context, u: Unit, goals: number[]): Float64Array {
  const { s } = c;
  // Units are ignored: the field depends only on how the unit moves and on the goals.
  const moveType = unitStats(c.rules, u.type).moveType;
  let h = 0x811c9dc5;
  for (const g of goals) h = Math.imul(h ^ g, 0x01000193);
  const key = `${u.owner}|${moveType}|${goals.length}|${h >>> 0}`;
  const cached = c.fields.get(key);
  if (cached) return cached;
  const costKey = `${u.owner}|${moveType}`;
  let costs = c.costs.get(costKey);
  if (!costs) {
    costs = new Int8Array(s.width * s.height);
    for (let i = 0; i < costs.length; i++) costs[i] = tileMoveCost(s, c.rules, u, i % s.width, Math.floor(i / s.width));
    c.costs.set(costKey, costs);
  }
  const d = new Float64Array(s.width * s.height).fill(Infinity);
  c.fields.set(key, d);
  const queue: number[] = [];
  for (const g of goals) {
    if (d[g] === 0) continue;
    d[g] = 0;
    queue.push(g);
  }
  // Costs are small integers: a bucket queue keeps it linear.
  const buckets: number[][] = [queue];
  for (let k = 0; k < buckets.length; k++) {
    for (const idx of buckets[k] ?? []) {
      if (d[idx] !== k) continue;
      const x = idx % s.width;
      const y = Math.floor(idx / s.width);
      const enter = costs[idx]!;
      // Goals the unit cannot stand on (a ship to shoot at) still pull from their neighbours.
      const step = enter > 0 ? enter : k === 0 ? 1 : -1;
      if (step < 0) continue;
      for (const [dx, dy] of DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        if (!inBounds(s, nx, ny)) continue;
        const n = tileIndex(s, nx, ny);
        const nd = k + step;
        if (nd < d[n]!) {
          d[n] = nd;
          (buckets[nd] ??= []).push(n);
        }
      }
    }
  }
  return d;
}

/** Where a unit wants to go when it has nothing better to do this turn. */
export function goals(c: Context, u: Unit): number[] {
  const { s, rules } = c;
  const st = unitStats(rules, u.type);
  const out: number[] = [];
  // A loaded transport heads for where its cargo can be dropped close to the cargo's own goals.
  if (u.cargo.length) {
    const cargo = s.units.find((o) => o.id === u.cargo[0]);
    if (cargo) {
      const drops = dropGoals(c, movedTo(cargo, u.x, u.y));
      if (drops.length) return drops;
    }
  }
  // An empty transport goes to fetch the foot soldiers that are far from (or cut off from) their goals.
  if (st.carries && st.maxRange === 0) {
    for (const o of stranded(c)) if (canBoard(rules, o, u)) out.push(tileIndex(s, o.x, o.y));
    if (out.length) return out;
  }
  // Badly hurt: back to an own property that repairs it.
  if (shownHp(u.hp) <= 3 && !(st.captures && u.capture)) {
    for (let i = 0; i < s.tiles.length; i++) {
      const t = s.tiles[i]!;
      if (t.owner === c.me && st.repairOn.includes(t.terrain)) out.push(i);
    }
    if (out.length) return out;
  }
  // The mission's objective first: the tile to reach, the tiles to capture.
  if (c.aims.reach.size) return [...c.aims.reach];
  if (st.captures) {
    for (const i of c.aims.capture) if (capturable(c, i)) out.push(i);
    if (out.length) return out;
    for (const i of propertyTiles(c)) if (capturable(c, i)) out.push(i);
    if (out.length) return out;
  }
  if (st.maxRange > 0) {
    for (const e of c.enemies) {
      if (!pickWeapon(rules, u, e)) continue;
      const [minR, maxR] = attackRange(s, rules, movedTo(u, e.x, e.y));
      for (let y = e.y - maxR; y <= e.y + maxR; y++) {
        for (let x = e.x - maxR; x <= e.x + maxR; x++) {
          const d = dist(x, y, e.x, e.y);
          if (d >= minR && d <= maxR && inBounds(s, x, y)) out.push(tileIndex(s, x, y));
        }
      }
    }
    // Pipe seams to break when that is the objective.
    if (c.aims.seams && seamWeapon(rules, u)) {
      for (let i = 0; i < s.tiles.length; i++) {
        if (s.tiles[i]!.terrain !== 'pipeSeam') continue;
        const tx = i % s.width;
        const ty = Math.floor(i / s.width);
        const [minR, maxR] = attackRange(s, rules, movedTo(u, tx, ty));
        for (let y = ty - maxR; y <= ty + maxR; y++) {
          for (let x = tx - maxR; x <= tx + maxR; x++) {
            const d = dist(x, y, tx, ty);
            if (d >= minR && d <= maxR && inBounds(s, x, y)) out.push(tileIndex(s, x, y));
          }
        }
      }
    }
    // Enemy structures it can damage (the only target when an army fights through them).
    for (const structure of s.structures) {
      if (structure.destroyed || (structure.owner !== null && sameTeam(s, structure.owner, c.me)) || !structureWeapon(rules, u, structure)) continue;
      const [tx, ty] = structureTargetTile(structure);
      const [minR, maxR] = attackRange(s, rules, movedTo(u, tx, ty));
      for (let y = ty - maxR; y <= ty + maxR; y++) {
        for (let x = tx - maxR; x <= tx + maxR; x++) {
          const d = dist(x, y, tx, ty);
          if (d >= minR && d <= maxR && inBounds(s, x, y)) out.push(tileIndex(s, x, y));
        }
      }
    }
    if (out.length) return out;
  }
  // Nothing in sight: head for the enemy's properties, else stay with the army.
  for (let i = 0; i < s.tiles.length; i++) {
    const t = s.tiles[i]!;
    if (t.owner !== null && !sameTeam(s, t.owner, c.me)) out.push(i);
  }
  if (out.length && st.maxRange > 0) return out;
  for (const o of s.units) if (o.owner === c.me && o.id !== u.id && o.carriedBy === null && unitStats(rules, o.type).maxRange > 0) out.push(tileIndex(s, o.x, o.y));
  return out;
}

/** Tiles a transport should reach to drop `cargo` (at the transport's place) near its goals. */
function dropGoals(c: Context, cargo: Unit): number[] {
  const { s } = c;
  const cf = distanceField(c, cargo, goals(c, cargo));
  const near = 2 * unitStats(c.rules, cargo.type).move;
  const out = new Set<number>();
  for (let i = 0; i < cf.length; i++) {
    if (!(cf[i]! <= near)) continue;
    const x = i % s.width;
    const y = Math.floor(i / s.width);
    for (const [dx, dy] of DIRS) if (inBounds(s, x + dx, y + dy)) out.add(tileIndex(s, x + dx, y + dy));
  }
  return [...out];
}

/** Own capturing units (not carried) that are far from what they want to capture, or cut off from it. */
export function stranded(c: Context): Unit[] {
  const { s, rules } = c;
  const key = s.units.length * 131 + s.day;
  if (c.strandedKey === key && c.strandedCache) return c.strandedCache;
  const out: Unit[] = [];
  for (const o of s.units) {
    const st = unitStats(rules, o.type);
    if (o.owner !== c.me || o.carriedBy !== null || !st.captures || o.capture) continue;
    const d = distanceField(c, o, goals(c, o))[tileIndex(s, o.x, o.y)]!;
    if (!(d <= 3 * st.move)) out.push(o);
  }
  c.strandedKey = key;
  c.strandedCache = out;
  return out;
}
