import type { TerrainId } from '@awm/engine';

/**
 * The diorama's relief, pure: heights of the ground (1 = a tile's width) from the map's terrain
 * and from where the ground pictures show water. Plains lie at 0, roads a little below, woods and
 * mountains on low mounds (their height is their drawings', made volumes: `voxels.ts`); the sea, rivers and the water around coasts and reefs sink below the
 * water's surface, deeper away from the land, so beaches slope gently down to it.
 */

/** Ground pixels per tile in the pictures (the games' 16x16 blocks). */
export const TILE_PX = 16;
/** Vertices per tile side of the ground's mesh. */
export const SUBDIVISIONS = 4;
/** Height of the water's surface. */
export const WATER_LEVEL = -0.07;
/** The sea floor near the shore and far from it. */
const SHORE_FLOOR = -0.26;
const DEEP_FLOOR = -0.5;
/** Reach of a tile's mound from its middle, in tiles. */
const MOUND = 0.85;
/** Vertices from the shore over which the sea floor goes from shallow to deep. */
const DEEPENING = 10;

/** How high a tile's land rises at its middle (water is read from the pictures, not from here). */
export function landLift(terrain: TerrainId): number {
  switch (terrain) {
    case 'mountain':
      return 0.08;
    case 'wood':
      return 0.03;
    case 'road':
    case 'bridge':
      return -0.015;
    default:
      return 0;
  }
}

/** Terrains whose pictures may show water (a coast is drawn on its sea tile, a bridge over its river). */
export function mayShowWater(terrain: TerrainId): boolean {
  return terrain === 'sea' || terrain === 'reef' || terrain === 'shoal' || terrain === 'river' || terrain === 'bridge';
}

/** The ground's heights, one per vertex: (`cols` x `rows`) vertices, `SUBDIVISIONS` per tile. */
export interface Relief {
  cols: number;
  rows: number;
  heights: Float32Array;
  /** Per vertex, how much of the ground around it is water (0 to 1). */
  water: Float32Array;
}

/**
 * Builds the relief of a `width` x `height` map. `water` tells, per ground pixel
 * (`TILE_PX` per tile), whether the picture shows water there.
 */
export function buildRelief(width: number, height: number, terrains: readonly TerrainId[], water: Uint8Array): Relief {
  const cols = width * SUBDIVISIONS + 1;
  const rows = height * SUBDIVISIONS + 1;
  const wet = waterAtVertices(width, height, water, cols, rows);
  const depth = distanceFromShore(wet, cols, rows);
  const heights = new Float32Array(cols * rows);
  for (let vy = 0; vy < rows; vy++) {
    for (let vx = 0; vx < cols; vx++) {
      const i = vy * cols + vx;
      const land = landAt(width, height, terrains, vx / SUBDIVISIONS, vy / SUBDIVISIONS);
      const floor = SHORE_FLOOR + (DEEP_FLOOR - SHORE_FLOOR) * Math.min(1, depth[i]! / DEEPENING);
      const w = wet[i]!;
      heights[i] = land * (1 - w) + floor * w;
    }
  }
  return { cols, rows, heights, water: wet };
}

/** Height of the relief at (x, z) in tiles, between its vertices. */
export function heightAt(r: Relief, x: number, z: number): number {
  const fx = Math.min(r.cols - 1.001, Math.max(0, x * SUBDIVISIONS));
  const fz = Math.min(r.rows - 1.001, Math.max(0, z * SUBDIVISIONS));
  const x0 = Math.floor(fx);
  const z0 = Math.floor(fz);
  const tx = fx - x0;
  const tz = fz - z0;
  const h = (a: number, b: number) => r.heights[(z0 + b) * r.cols + x0 + a]!;
  return (h(0, 0) * (1 - tx) + h(1, 0) * tx) * (1 - tz) + (h(0, 1) * (1 - tx) + h(1, 1) * tx) * tz;
}

/** The share of water pixels around each vertex, softened once so coasts slope instead of stepping. */
function waterAtVertices(width: number, height: number, water: Uint8Array, cols: number, rows: number): Float32Array {
  const pxW = width * TILE_PX;
  const pxH = height * TILE_PX;
  const step = TILE_PX / SUBDIVISIONS;
  const raw = new Float32Array(cols * rows);
  for (let vy = 0; vy < rows; vy++) {
    for (let vx = 0; vx < cols; vx++) {
      let n = 0;
      let wetPx = 0;
      for (let py = vy * step - step / 2; py < vy * step + step / 2; py++) {
        for (let px = vx * step - step / 2; px < vx * step + step / 2; px++) {
          // Off the map, the nearest pixel on its edge.
          const cx = Math.min(pxW - 1, Math.max(0, px));
          const cy = Math.min(pxH - 1, Math.max(0, py));
          wetPx += water[cy * pxW + cx]!;
          n++;
        }
      }
      raw[vy * cols + vx] = wetPx / n;
    }
  }
  const out = new Float32Array(cols * rows);
  for (let vy = 0; vy < rows; vy++) {
    for (let vx = 0; vx < cols; vx++) {
      let sum = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const x = vx + dx;
          const y = vy + dy;
          if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
          const k = dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1;
          sum += raw[y * cols + x]! * k;
          n += k;
        }
      }
      out[vy * cols + vx] = sum / n;
    }
  }
  return out;
}

/** Vertices to the nearest mostly dry vertex (a city-block walk), for the sea floor's slope. */
function distanceFromShore(wet: Float32Array, cols: number, rows: number): Float32Array {
  const d = new Float32Array(cols * rows).fill(Infinity);
  const queue: number[] = [];
  for (let i = 0; i < d.length; i++) {
    if (wet[i]! < 0.5) {
      d[i] = 0;
      queue.push(i);
    }
  }
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q]!;
    const x = i % cols;
    const y = (i - x) / cols;
    for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) {
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      const j = ny * cols + nx;
      if (d[j]! <= d[i]! + 1) continue;
      d[j] = d[i]! + 1;
      queue.push(j);
    }
  }
  // A map all water: the floor is deep everywhere.
  for (let i = 0; i < d.length; i++) if (d[i] === Infinity) d[i] = DEEPENING;
  return d;
}

/** The land's height at (x, y) tiles: each tile's lift in a mound around its middle, the highest one. */
function landAt(width: number, height: number, terrains: readonly TerrainId[], x: number, y: number): number {
  let best = 0;
  let lowest = 0;
  // Tiles whose mound (0.85 tiles around the middle) reaches the point.
  for (let ty = Math.floor(y - MOUND - 0.5); ty <= Math.floor(y + MOUND - 0.5); ty++) {
    for (let tx = Math.floor(x - MOUND - 0.5); tx <= Math.floor(x + MOUND - 0.5); tx++) {
      if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
      const lift = landLift(terrains[ty * width + tx]!);
      if (lift < 0) {
        // Roads sink flat over their whole tile.
        if (x >= tx && x <= tx + 1 && y >= ty && y <= ty + 1) lowest = Math.min(lowest, lift);
        continue;
      }
      const d = Math.hypot(x - (tx + 0.5), y - (ty + 0.5)) / MOUND;
      if (d < 1) best = Math.max(best, lift * (1 - d * d) * (1 - d * d));
    }
  }
  return best > 0 ? best : lowest;
}
