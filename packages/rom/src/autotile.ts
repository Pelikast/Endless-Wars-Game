/**
 * Which block of the tileset draws a terrain on its tile, learned from the game's own maps: the
 * one they use for the same neighbourhood; for a neighbourhood they never show, one showing the
 * right joins, coasts and tops (`autotile-shapes.ts`, `autotile-compose.ts`).
 */
import { TERRAINS, type TerrainId } from '@awm/engine';
import type { ArtKit } from './art.js';
import { BlockComposer, shapeTable, type Drawn } from './autotile-compose.js';
import { group, shapeKey } from './autotile-shapes.js';
import { TERRAIN_CODE_OF } from './gba.js';

/** What a kit knows of the shapes its blocks show (`autotile-shapes.ts`). */
export interface AutotileShapes {
  /** Shape (`shapeKey`) each map tile id of the game shows. */
  drawn: Record<number, string>;
  /** Map tile id (maybe composed, past the game's own) for every shape. */
  table: Record<string, number>;
}

/** Order of the neighbours in a key: N, NE, E, SE, S, SW, W, NW. */
const AROUND = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
] as const;

type CodeAt = (x: number, y: number) => number;

const gridCodes = (codes: ArrayLike<number>, w: number, h: number): CodeAt => (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : codes[y * w + x]!);

/** A tile's neighbourhood: its code, its neighbours' groups, and the same with the terrain itself off the map. */
interface Near {
  self: number;
  g: string[];
  inner: string[];
}

function around(codeAt: CodeAt, x: number, y: number): Near {
  const self = codeAt(x, y);
  const g = AROUND.map(([dx, dy]) => group(codeAt(x + dx, y + dy)));
  const own = group(self);
  return { self, g, inner: g.map((c) => (c === 'x' ? own : c)) };
}

/** Keys from the most to the least precise: every neighbour, then the four sides, then the terrain alone. */
function keys({ self, g, inner }: Near): string[] {
  const side = (a: string[]) => a.filter((_, i) => i % 2 === 0).join('');
  return [`${self}:${g.join('')}`, `${self}:${inner.join('')}`, `${self}|${side(g)}`, `${self}|${side(inner)}`, `${self}`];
}

/**
 * The block of a tile: the game's for this very neighbourhood when the table has it; else the one
 * for its sides, kept when it shows what this neighbourhood calls for (`shapes`).
 */
function lookup(autotile: Record<string, number>, shapes: AutotileShapes | undefined, near: Near, ks: string[] = keys(near)): number {
  let level = 0;
  while (level < ks.length && autotile[ks[level]!] === undefined) level++;
  const id = autotile[ks[level] ?? ''] ?? autotile['1'] ?? 0;
  // The first two keys hold the whole neighbourhood.
  if (level < 2 || !shapes) return id;
  const shape = shapeKey(near.self, near.inner, near.g);
  return shape === null || shapes.drawn[id] === shape ? id : (shapes.table[shape] ?? id);
}

/** Uses of a block by shape, apart for the tiles away from the map's edge (there the games draw as they like). */
interface Tally {
  inside: Map<string, number>;
  edge: Map<string, number>;
}

/**
 * A sea beside a port: the games draw some as a coast and some as open water with the harbour's
 * corners, so what such a block shows cannot be told from its neighbours.
 */
const harbour = (codeAt: CodeAt, self: number, x: number, y: number) => self === TERRAIN_CODE_OF.sea && AROUND.some(([dx, dy]) => codeAt(x + dx, y + dy) === TERRAIN_CODE_OF.port);

/** Counts which tile id the game's maps use for each terrain and neighbourhood. */
export class AutotileLearner {
  private counts = new Map<string, Map<number, number>>();
  /** Next, less precise key of each key. */
  private parent = new Map<string, string>();
  private tallies = new Map<number, Map<number, Tally>>();
  /** Each neighbourhood of the game's maps, by its most precise key. */
  private seen = new Map<string, { near: Near; ks: string[] }>();
  /** `mask`: bits of a map tile id that index the table (GBA 0x1ff, Dual Strike 0x3ff). */
  constructor(private table: Uint8Array, private mask = 0x1ff) {}

  /** `table`: the map's own tile table when the game reads it with another (Dual Strike's Grand Bolt map). */
  add(ids: ArrayLike<number>, w: number, h: number, table: Uint8Array = this.table): void {
    const codes = Uint8Array.from({ length: w * h }, (_, i) => table[ids[i]! & this.mask]! & 0x1f);
    const codeAt = gridCodes(codes, w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const id = ids[y * w + x]!;
        const near = around(codeAt, x, y);
        const ks = keys(near);
        this.seen.set(ks[0]!, { near, ks });
        ks.forEach((k, i) => i + 1 < ks.length && this.parent.set(k, ks[i + 1]!));
        for (const k of ks) {
          let m = this.counts.get(k);
          if (!m) this.counts.set(k, (m = new Map()));
          m.set(id, (m.get(id) ?? 0) + 1);
        }
        if (!harbour(codeAt, near.self, x, y)) this.tally(near.self, id, shapeKey(near.self, near.inner, near.g), near.g.includes('x'));
      }
    }
  }

  private tally(code: number, id: number, shape: string | null, edge: boolean): void {
    // A tile drawn as another terrain (`shapeKey`) teaches nothing of its own.
    if (!shape?.startsWith(`${code}:`)) return;
    let byId = this.tallies.get(code);
    if (!byId) this.tallies.set(code, (byId = new Map()));
    let t = byId.get(id);
    if (!t) byId.set(id, (t = { inside: new Map(), edge: new Map() }));
    const uses = edge ? t.edge : t.inside;
    const vector = shape.slice(shape.indexOf(':') + 1);
    uses.set(vector, (uses.get(vector) ?? 0) + 1);
  }

  /** What each block shows: of each feature, what most of its uses call for. */
  private drawn(standing: NonNullable<ArtKit['tall']>): Map<number, Drawn[]> {
    const out = new Map<number, Drawn[]>();
    for (const [code, byId] of this.tallies) {
      // Where every block carries a standing drawing (Dual Strike's mountains), that drawing is the whole terrain.
      if ([...byId.keys()].every((id) => standing[id])) continue;
      const list = [...byId].map(([id, t]) => {
        const uses = [...(t.inside.size ? t.inside : t.edge)];
        const vector = Array.from({ length: uses[0]![0].length }, (_, i) => majority(uses, i)).join('');
        const count = [...t.inside.values(), ...t.edge.values()].reduce((a, b) => a + b, 0);
        return { id, vector, count };
      });
      out.set(code, list);
    }
    return out;
  }

  private best(): Record<string, number> {
    const best = new Map<string, number>();
    for (const [k, m] of this.counts) {
      let id = -1;
      let n = 0;
      // Ties go to the lowest id, so the result does not depend on map order.
      for (const [i, c] of m) if (c > n || (c === n && i < id)) [id, n] = [i, c];
      best.set(k, id);
    }
    // A key that picks what the next one would is left out (the lookup falls through to it).
    const out: Record<string, number> = {};
    for (const [k, id] of best) {
      const up = this.parent.get(k);
      if (up === undefined || best.get(up) !== id) out[k] = id;
    }
    return out;
  }

  /**
   * The table of the game's neighbourhoods and what draws the others, `blocks` with the composed
   * ones appended. `tiles`, `palette`: the clear look, to compose by colour; `standing`: the kit's `tall`.
   */
  result(blocks: Uint16Array, tiles: Uint8Array, palette: ArrayLike<number>, standing: ArtKit['tall'] = {}): { autotile: Record<string, number>; blocks: Uint16Array; shapes: AutotileShapes } {
    const autotile = this.best();
    const drawn = this.drawn(standing ?? {});
    const composer = new BlockComposer(blocks, tiles, palette);
    const shapes: AutotileShapes = { drawn: {}, table: shapeTable(drawn, composer) };
    for (const [code, list] of drawn) for (const d of list) shapes.drawn[d.id] = `${code}:${d.vector}`;
    this.keepOwn(autotile, shapes);
    return { autotile, blocks: composer.result(), shapes };
  }

  /**
   * Keeps in the table the neighbourhoods of the game's maps that were left out of it and whose
   * block the shapes would not give back: its maps are drawn as before shapes.
   */
  private keepOwn(autotile: Record<string, number>, shapes: AutotileShapes): void {
    const before = { ...autotile };
    // A kept neighbourhood is also the key of others that differ only at the map's edge: again until none is added.
    for (let added = true; added; ) {
      added = false;
      for (const [key, { near, ks }] of this.seen) {
        const own = lookup(before, undefined, near, ks);
        if (lookup(autotile, shapes, near, ks) === own) continue;
        autotile[key] = own;
        added = true;
      }
    }
  }
}

/** Commonest character at position `i` of the vectors, weighted by their uses; ties to the first in order. */
function majority(uses: [string, number][], i: number): string {
  const n = new Map<string, number>();
  for (const [vector, count] of uses) n.set(vector[i]!, (n.get(vector[i]!) ?? 0) + count);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
}

/** The terrain code a kit draws an engine terrain with (Dual Strike has a com tower of its own, code 22). */
function terrainCode(kit: ArtKit, t: TerrainId): number {
  return t === 'comTower' && kit.game === 'awds' ? 22 : (TERRAIN_CODE_OF[t] ?? 1);
}

/**
 * Terrains a kit has no drawing of: no block learned from its game's maps (`terrainBlocks` draws
 * a plain instead) and no building (AW1: pipes, seams, silos, labs, the ground of Black Hole's
 * structures).
 */
export function undrawnTerrains(kit: ArtKit): Set<TerrainId> {
  const codes = new Set(Object.keys(kit.autotile).map((k) => k.split(/[:|]/)[0]));
  const building = (t: TerrainId) => !!kit.tallBuildings?.[t] || !!kit.tallBuildings?.[`${t}:neutral`];
  return new Set(TERRAINS.filter((t) => !codes.has(String(terrainCode(kit, t))) && !building(t)));
}

/** Map tile ids to draw a grid of engine terrains (`structure` cells get their own blocks too). */
export function terrainBlocks(kit: ArtKit, w: number, h: number, terrainAt: (i: number) => TerrainId): Uint16Array {
  const codes = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) codes[i] = terrainCode(kit, terrainAt(i));
  const codeAt = gridCodes(codes, w, h);
  const out = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = lookup(kit.autotile, kit.shapes, around(codeAt, x, y));
  return out;
}
