/**
 * The board a layout is drawn on, in "front" coordinates: `u` runs from army 1's end to army 2's
 * (0 to length - 1), `v` across. What is painted on one half is answered on the other by the plan's
 * symmetry, so families never care about which way the finished map is turned (`toMapDef` does).
 */
import { isProperty, moveCost, type MoveType, type Ruleset, type TerrainId, type UnitTypeId } from '@awm/engine';
import type { Symmetry } from './types.js';

export type Spot = [u: number, v: number];

export interface Cell {
  terrain: TerrainId;
  /** Properties only: 0, 1 or null (neutral). */
  owner: number | null;
}

export interface Placement {
  type: UnitTypeId;
  owner: number;
  u: number;
  v: number;
}

const STEPS: readonly Spot[] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

export const manhattan = ([au, av]: Spot, [bu, bv]: Spot): number => Math.abs(au - bu) + Math.abs(av - bv);

const otherSide = (owner: number | null): number | null => (owner === null ? null : 1 - owner);

export class Board {
  private readonly cells: Cell[];
  units: Placement[] = [];

  constructor(
    readonly length: number,
    readonly width: number,
    readonly symmetry: Symmetry,
    fill: TerrainId = 'plain',
  ) {
    this.cells = Array.from({ length: length * width }, () => ({ terrain: fill, owner: null }));
  }

  inside(u: number, v: number): boolean {
    return u >= 0 && v >= 0 && u < this.length && v < this.width;
  }

  /** The tile answering (u, v) on the other half. */
  partner(u: number, v: number): Spot {
    return this.symmetry === 'mirror' ? [this.length - 1 - u, v] : [this.length - 1 - u, this.width - 1 - v];
  }

  get(u: number, v: number): Cell {
    const cell = this.inside(u, v) ? this.cells[v * this.length + u] : undefined;
    if (!cell) throw new RangeError(`tile ${u},${v} is off the board`);
    return cell;
  }

  terrain(u: number, v: number): TerrainId {
    return this.get(u, v).terrain;
  }

  /** One tile only (the asymmetries, and the shared steps of the families). */
  set(u: number, v: number, terrain: TerrainId, owner: number | null = null): void {
    const cell = this.get(u, v);
    cell.terrain = terrain;
    cell.owner = isProperty(terrain) ? owner : null;
  }

  /** A tile and its partner, the partner's owner being the other army. */
  paint(u: number, v: number, terrain: TerrainId, owner: number | null = null): void {
    const [pu, pv] = this.partner(u, v);
    if (pu !== u || pv !== v) this.set(pu, pv, terrain, otherSide(owner));
    this.set(u, v, terrain, pu === u && pv === v ? null : owner);
  }

  /** Every tile, row by row. */
  spots(): Spot[] {
    return this.cells.map((_, i): Spot => [i % this.length, Math.floor(i / this.length)]);
  }

  neighbours(u: number, v: number): Spot[] {
    return STEPS.map(([du, dv]): Spot => [u + du, v + dv]).filter(([a, b]) => this.inside(a, b));
  }

  touches(u: number, v: number, test: (t: TerrainId) => boolean): boolean {
    return this.neighbours(u, v).some(([a, b]) => test(this.terrain(a, b)));
  }

  /** Army 1's own end of the board: nearer its side than the other. */
  homeHalf(u: number): boolean {
    return u * 2 < this.length - 1;
  }

  find(terrain: TerrainId, owner: number | null): Spot[] {
    return this.spots().filter(([u, v]) => this.get(u, v).terrain === terrain && this.get(u, v).owner === owner);
  }

  /** Movement points from `from` to every tile for a move type in clear weather; -1: out of reach. `wall` closes one tile. */
  travel(rules: Ruleset, moveType: MoveType, from: Spot, wall?: Spot): Int32Array {
    const cost = new Int32Array(this.length * this.width).fill(-1);
    const buckets: Spot[][] = [[from]];
    cost[from[1] * this.length + from[0]] = 0;
    for (let c = 0; c < buckets.length; c++) {
      for (const [u, v] of buckets[c] ?? []) {
        if (cost[v * this.length + u] !== c) continue;
        for (const [a, b] of this.neighbours(u, v)) {
          const step = moveCost(rules, 'default', 'clear', moveType, this.terrain(a, b));
          if (step < 0 || (wall && wall[0] === a && wall[1] === b)) continue;
          const at = b * this.length + a;
          if (cost[at]! >= 0 && cost[at]! <= c + step) continue;
          cost[at] = c + step;
          (buckets[c + step] ??= []).push([a, b]);
        }
      }
    }
    return cost;
  }
}
