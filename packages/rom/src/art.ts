import type { BattleFace } from './battle.js';
import { TERRAINS, type GameId, type Landscape, type TerrainId, type UnitTypeId } from '@awm/engine';
import { ARMIES, TERRAIN_CODE_OF } from './gba.js';
import type { MeteorKit } from './gbameteor.js';

/**
 * Map graphics read from the player's ROM (terrain tiles, buildings, unit
 * sprites and their palettes), kept on the device like the missions and drawn
 * by the client's ROM theme. Nothing here is ever committed or sent.
 *
 * This file holds the kit and what the client draws from it; the readers are in `gbaart.ts`
 * and `dsart.ts`.
 *
 * AW2 (`readAw2Art`; see docs/research/README.md, "Map graphics"):
 * - the map tileset is LZ77 data loaded at 0x06008000 (BG char block 2): 768 4bpp tiles;
 * - each map tile id (the u16 of the maps) is a 16x16 block of four tilemap entries
 *   (tile, flips, palette), 0x400 blocks right before the tile id -> terrain table;
 * - the three weather palettes (clear, rain, snow: 8 BG palettes each) come right before the blocks;
 * - cities, bases, airports, ports, labs and silos are drawn over the block from tiles 0x280..
 *   of the same set, coloured by the army palettes (Orange Star, Blue Moon, Green Earth, Yellow
 *   Comet, Black Hole, then the same five dimmed); the HQs are not among them (those tiles
 *   repeat the laser's and the minicannons'): they are 16x32 sprites (`tallBuildings`);
 * - units are 16x16 sprites (four tiles each, three animation frames) indexed by
 *   army and unit type (sub_080261A4), coloured by the same army palettes;
 * - the structures are sprites over plain blocks (`readAw2Structures`, `gbastructures.ts`).
 *
 * AW1 (`readAw1Art`, `gbaart.ts`): same tileset and block formats with the block quarters in
 * another order; units are background tiles copied frame by frame; buildings
 * are 16x32 sprites (`tallBuildings`, like Dual Strike's, with snowy ones).
 *
 * Dual Strike (`readDsArt`, `dsart.ts`): the map is drawn in 3D from 16x16 textures, cut
 * here into the same tiles and blocks; mountains, woods and buildings are
 * 16x32 drawings standing on their tile (`tall`), units 32x32 sprites drawn at
 * tile size (`unitSize`).
 */
export interface ArtKit {
  game: GameId;
  /** `ART_VERSION` of the reader. */
  version: number;
  /** 4bpp 8x8 tiles of the map tileset. */
  bgTiles: Uint8Array;
  /** Four tilemap entries (top left, top right, bottom left, bottom right) per map tile id. */
  blocks: Uint16Array;
  /**
   * BG palettes per weather: clear, snow, rain (128 BGR555 colours each on GBA). Dual Strike has
   * no rain palette, and its snow one is the snow landscape's (its weather leaves the map as it is).
   */
  bgPalettes: Uint16Array[];
  /** 16-colour palettes: the five armies, then the same five dimmed (units that have moved). */
  armyPalettes: Uint16Array;
  /** Building sprites: first `bgTiles` tile of a 16x16 block laid out 32 tiles wide. Keys: kind, or `hq:army`. */
  buildings: Record<string, number>;
  /** 4bpp unit sprite sheet: sprite n is tiles 4n..4n+3. */
  unitTiles: Uint8Array;
  /** Sprite index per unit type, one per army (`ARMY_ORDER`). */
  units: Partial<Record<UnitTypeId, number[]>>;
  /** Offset added to a sprite index for each animation frame. */
  frames: number[];
  /** Map tile id for a terrain and its neighbourhood, learned from the game's own maps (`blockKey`). */
  autotile: Record<string, number>;
  /**
   * Dual Strike: 16x32 drawings standing on map tile ids (reaching into the
   * tile above): [first `bgTiles` tile of 2x4 tiles in rows, palette].
   */
  tall?: Record<number, [number, number]>;
  /**
   * Dual Strike and AW1: 16x32 building drawings, keys kind, `hq:army` or `kind:neutral` (AW2: only
   * `hq:army`, its other properties being `buildings`):
   * [first tile, palette of the neutral one]; an army's is that palette + its index + 1.
   */
  tallBuildings?: Record<string, [number, number]>;
  /** AW1: tiles from a building drawing to its snowy one (`tallBuildings`). */
  tallSnow?: number;
  /** Unit sprite size in pixels (16; Dual Strike 32, drawn at tile size). */
  unitSize?: number;
  /**
   * Dual Strike and AW2: structure drawings [first tile, palette, width, height in
   * pixels], keys type or `type:facing`, and `destroyed`; they stand on the
   * bottom of the footprint, centred. Dual Strike's are in the map's look, AW2's in
   * `structureSheet`.
   */
  structures?: Record<string, [number, number, number, number]>;
  /**
   * AW2: the tiles (in rows) and palette rows of its `structures`, sprites the game lays over
   * plain ground (`readAw2Structures`). Row 0 is Black Hole's colours, row 1 takes its place when
   * Black Hole does not play, row 2 is the volcano's. Absent from kits read before.
   */
  structureSheet?: { tiles: Uint8Array; palette: Uint16Array };
  /**
   * AW1 / AW2: dialogue pictures by face id without the game ("nell", "soldier:blueMoon"), by
   * mood (Dual Strike's are in its `BattleKit`).
   */
  portraits?: Record<string, BattleFace>;
  /** Dual Strike: the walking drawings of the units on the move (`readDsWalk`). */
  walk?: UnitWalk;
  /**
   * Dual Strike: the ground of the desert and wasteland landscapes (map header +0x1A,
   * `MapDef.landscape`): their own tiles, laid out like `bgTiles`, and BG palettes. Absent from
   * kits read before.
   */
  landscapes?: { tiles: Uint8Array; palettes: Partial<Record<Landscape, Uint16Array>> };
  /** AW1 / AW2: Sturm's meteor (`readGbaMeteor`). Absent from kits read before. */
  meteor?: MeteorKit;
  /** Dual Strike: the Grand Bolt (`readGrandBolt`). Absent from kits read before. */
  grandBolt?: GrandBoltArt;
}

/**
 * Dual Strike's Grand Bolt (Means to an End), which the game draws as ground in colours of its
 * own: one 16x16 drawing (four tiles: top left, top right, bottom left, bottom right) per map
 * tile it covers, as that map lays them.
 */
export interface GrandBoltArt {
  /** Width of the picture in map tiles (`cells` gives its height). */
  width: number;
  /** 4bpp 8x8 tiles. */
  tiles: Uint8Array;
  /** Its 16 colours. */
  palette: Uint16Array;
  /** First tile of each map tile's drawing, in rows from the picture's top left; -1 where the Bolt leaves the ground alone. */
  cells: Int16Array;
  /** Where its weak points are in the picture (x, y in map tiles). */
  weakPoints: [number, number][];
  /** First tile of a destroyed weak point's drawing: the body it becomes. */
  destroyed: number;
}

/** What a map is drawn with: the tiles (`bgTiles` layout) and BG palette of its landscape and weather. */
export interface MapLook {
  tiles: Uint8Array;
  palette: ArrayLike<number>;
}

/** The kit's clear look: its own tiles in the clear palette. */
export const clearLook = (kit: ArtKit): MapLook => ({ tiles: kit.bgTiles, palette: kit.bgPalettes[0]! });

/** One step of a walking cycle: frame in `UnitWalk.tiles` counted from the unit's first, mirrored, length in 1/60 s. */
export type WalkStep = [frame: number, mirrored: boolean, ticks: number];

/** Headings of the walking cycles, in the order of the games' direction numbers (sturmds UnitShowTask frames 0-3). */
export const WALK_HEADINGS = ['left', 'right', 'down', 'up'] as const;
export type WalkHeading = (typeof WALK_HEADINGS)[number];

/**
 * Map units on the move: square frames of `size` pixels (8x8 4bpp tiles in rows, coloured by the army
 * palettes), centred on the tile and standing on its bottom, drawn at `unitSize` pixels per tile.
 */
export interface UnitWalk {
  size: number;
  tiles: Uint8Array;
  /** First frame per unit type, one per army (`ARMY_ORDER`). */
  units: Partial<Record<UnitTypeId, number[]>>;
  /** Looping cycle per unit type and heading (`WALK_HEADINGS` order). */
  cycles: Partial<Record<UnitTypeId, WalkStep[][]>>;
}

export const ART_VERSION = 9;

/** Army order of the palettes and of `ArtKit.units`. */
export const ARMY_ORDER = ARMIES.slice(1) as string[];

/** Neighbourhood class of a terrain code, for the autotile keys. */
const GROUP = 'llrmfdhwhhhhbshpphhwh';
function group(code: number): string {
  return code < 0 ? 'x' : code >= 21 ? 'h' : (GROUP[code] ?? 'l');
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

/** Keys from the most to the least precise: every neighbour, then the four sides, then the terrain alone. */
function keys(codeAt: (x: number, y: number) => number, x: number, y: number): string[] {
  const self = codeAt(x, y);
  const g = AROUND.map(([dx, dy]) => group(codeAt(x + dx, y + dy)));
  const own = group(self);
  const side = (a: string[]) => a.filter((_, i) => i % 2 === 0).join('');
  const inner = g.map((c) => (c === 'x' ? own : c));
  return [`${self}:${g.join('')}`, `${self}:${inner.join('')}`, `${self}|${side(g)}`, `${self}|${side(inner)}`, `${self}`];
}

/** Counts which tile id the game's maps use for each terrain and neighbourhood. */
export class AutotileLearner {
  private counts = new Map<string, Map<number, number>>();
  /** Next, less precise key of each key. */
  private parent = new Map<string, string>();
  /** `mask`: bits of a map tile id that index the table (GBA 0x1ff, Dual Strike 0x3ff). */
  constructor(private table: Uint8Array, private mask = 0x1ff) {}

  /** `table`: the map's own tile table when the game reads it with another (Dual Strike's Grand Bolt map). */
  add(ids: ArrayLike<number>, w: number, h: number, table: Uint8Array = this.table): void {
    const codeAt = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : table[ids[y * w + x]! & this.mask]! & 0x1f);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const id = ids[y * w + x]!;
        const ks = keys(codeAt, x, y);
        ks.forEach((k, i) => i + 1 < ks.length && this.parent.set(k, ks[i + 1]!));
        for (const k of ks) {
          let m = this.counts.get(k);
          if (!m) this.counts.set(k, (m = new Map()));
          m.set(id, (m.get(id) ?? 0) + 1);
        }
      }
    }
  }

  result(): Record<string, number> {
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
  const building = (t: TerrainId) => kit.buildings[t] !== undefined || !!kit.tallBuildings?.[t] || !!kit.tallBuildings?.[`${t}:neutral`];
  return new Set(TERRAINS.filter((t) => !codes.has(String(terrainCode(kit, t))) && !building(t)));
}

/** Map tile ids to draw a grid of engine terrains (`structure` cells get their own blocks too). */
export function terrainBlocks(kit: ArtKit, w: number, h: number, terrainAt: (i: number) => TerrainId): Uint16Array {
  const codes = new Int8Array(w * h);
  for (let i = 0; i < w * h; i++) codes[i] = terrainCode(kit, terrainAt(i));
  const codeAt = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : codes[y * w + x]!);
  const out = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let id: number | undefined;
      for (const k of keys(codeAt, x, y)) if ((id = kit.autotile[k]) !== undefined) break;
      out[y * w + x] = id ?? kit.autotile['1'] ?? 0;
    }
  }
  return out;
}

/** 8-bit channels of a BGR555 colour, as the GBA screen shows it. */
export function rgb555(c: number): [number, number, number] {
  const r = c & 31;
  const g = (c >> 5) & 31;
  const b = (c >> 10) & 31;
  return [(r << 3) | (r >> 2), (g << 3) | (g >> 2), (b << 3) | (b >> 2)];
}

/** Puts one 4bpp tile into a 16x16 RGBA buffer at (ox, oy). Colour 0 stays transparent when `clear`. */
function putTile(out: Uint8ClampedArray, tiles: Uint8Array, tile: number, pal: ArrayLike<number>, palBase: number, ox: number, oy: number, hf: boolean, vf: boolean, clear: boolean, width = 16): void {
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const sx = hf ? 7 - x : x;
      const sy = vf ? 7 - y : y;
      const b = tiles[tile * 32 + sy * 4 + (sx >> 1)] ?? 0;
      const v = sx & 1 ? b >> 4 : b & 15;
      const o = ((oy + y) * width + ox + x) * 4;
      if (v === 0 && clear) {
        out[o + 3] = 0;
        continue;
      }
      const [r, g, bl] = rgb555(pal[palBase + v] ?? 0);
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = bl;
      out[o + 3] = 255;
    }
  }
}

/** RGBA pixels (16x16) of a map tile id, in a look (`MapLook`; clear by default). */
export function blockPixels(kit: ArtKit, id: number, look: MapLook = clearLook(kit)): Uint8ClampedArray {
  const out = new Uint8ClampedArray(16 * 16 * 4);
  for (let q = 0; q < 4; q++) {
    const e = kit.blocks[id * 4 + q] ?? 0;
    putTile(out, look.tiles, e & 0x3ff, look.palette, (e >> 12) * 16, (q & 1) * 8, (q >> 1) * 8, !!(e & 0x400), !!(e & 0x800), false);
  }
  return out;
}

/** Neutral buildings' palette: Orange Star's (the first of `armyPalettes`) shades turned grey (the game recolours them the same way). */
export function neutralPalette(armyPalettes: Uint16Array): Uint16Array {
  return armyPalettes.slice(0, 16).map((c, i) => {
    if (i < 2 || i > 7) return c;
    const [r, g, b] = rgb555(c);
    const l = Math.min(31, Math.round(((r * 0.3 + g * 0.59 + b * 0.11) / 255) * 31 * 1.08));
    return l | (l << 5) | (l << 10);
  });
}

/** Palette of an army (index in `ARMY_ORDER`, -1 = neutral), dimmed for units that have moved. */
export function armyPalette(kit: ArtKit, army: number, dim = false): Uint16Array {
  if (army >= 0) return kit.armyPalettes.subarray((army + (dim ? 5 : 0)) * 16, (army + (dim ? 5 : 0)) * 16 + 16);
  return neutralPalette(kit.armyPalettes);
}

/** RGBA pixels (16x16) of a building sprite (colour 0 transparent). */
export function buildingPixels(kit: ArtKit, first: number, pal: ArrayLike<number>): Uint8ClampedArray {
  const out = new Uint8ClampedArray(16 * 16 * 4);
  [first, first + 1, first + 32, first + 33].forEach((t, q) => putTile(out, kit.bgTiles, t, pal, 0, (q & 1) * 8, (q >> 1) * 8, false, false, true));
  return out;
}

/** RGBA pixels (`kit.unitSize` square, 16 by default) of unit sprite `n` (colour 0 transparent). */
export function spritePixels(kit: ArtKit, n: number, pal: ArrayLike<number>): Uint8ClampedArray {
  const size = kit.unitSize ?? 16;
  const side = size / 8;
  const out = new Uint8ClampedArray(size * size * 4);
  for (let q = 0; q < side * side; q++) putTile(out, kit.unitTiles, n * side * side + q, pal, 0, (q % side) * 8, Math.floor(q / side) * 8, false, false, true, size);
  return out;
}

/** RGBA pixels (`walk.size` square) of walking frame `frame`, mirrored or not (colour 0 transparent). */
export function walkPixels(walk: UnitWalk, frame: number, pal: ArrayLike<number>, mirrored: boolean): Uint8ClampedArray {
  const size = walk.size;
  const side = size / 8;
  const out = new Uint8ClampedArray(size * size * 4);
  for (let q = 0; q < side * side; q++) {
    const col = q % side;
    putTile(out, walk.tiles, frame * side * side + q, pal, 0, (mirrored ? side - 1 - col : col) * 8, Math.floor(q / side) * 8, mirrored, false, true, size);
  }
  return out;
}

/**
 * RGBA pixels (16x32, or `w`x`h`) of a standing drawing (Dual Strike's, AW1's buildings), tiles in
 * rows, in BG palette row `palette` of a look (clear by default; colour 0 transparent).
 */
export function tallPixels(kit: ArtKit, first: number, palette: number, w = 16, h = 32, look: MapLook = clearLook(kit)): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  const cols = w / 8;
  for (let q = 0; q < (w * h) / 64; q++) putTile(out, look.tiles, first + q, look.palette, palette * 16, (q % cols) * 8, Math.floor(q / cols) * 8, false, false, true, w);
  return out;
}
