import type { GameId, TerrainId, UnitTypeId } from '@awm/engine';
import { GbaRom, lz77 } from './bytes.js';
import { ARMIES, TERRAIN_CODE_OF, UNITS } from './gba.js';

/**
 * Map graphics read from the player's ROM (terrain tiles, buildings, unit
 * sprites and their palettes), kept on the device like the missions and drawn
 * by the client's ROM theme. Nothing here is ever committed or sent.
 *
 * AW2 (see docs/research/README.md, « Graphismes ») :
 * - the map tileset is LZ77 data loaded at 0x06008000 (BG char block 2): 768 4bpp tiles;
 * - each map tile id (the u16 of the maps) is a 16x16 block of four tilemap entries
 *   (tile, flips, palette), 0x400 blocks right before the tile id -> terrain table;
 * - the three weather palettes (clear, rain, snow: 8 BG palettes each) come right before the blocks;
 * - properties and silos are drawn over the block from tiles 0x280.. of the same set,
 *   coloured by the army palettes (Orange Star, Blue Moon, Green Earth, Yellow Comet,
 *   Black Hole, then the same five dimmed);
 * - units are 16x16 sprites (four tiles each, three animation frames) indexed by
 *   army and unit type (sub_080261A4), coloured by the same army palettes.
 */
export interface ArtKit {
  game: GameId;
  /** `ART_VERSION` of the reader. */
  version: number;
  /** 4bpp 8x8 tiles of the map tileset. */
  bgTiles: Uint8Array;
  /** Four tilemap entries (top left, top right, bottom left, bottom right) per map tile id. */
  blocks: Uint16Array;
  /** BG palettes per weather (clear, snow, rain), 128 BGR555 colours each. */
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
}

export const ART_VERSION = 1;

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
  constructor(private table: Uint8Array) {}

  add(ids: ArrayLike<number>, w: number, h: number): void {
    const codeAt = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : this.table[ids[y * w + x]! & 0x1ff]! & 0x1f);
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

/** Map tile ids to draw a grid of engine terrains (`structure` cells get their own blocks too). */
export function terrainBlocks(kit: ArtKit, w: number, h: number, terrainAt: (i: number) => TerrainId): Uint16Array {
  const codes = new Int8Array(w * h);
  for (let i = 0; i < w * h; i++) codes[i] = TERRAIN_CODE_OF[terrainAt(i)] ?? 1;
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
function putTile(out: Uint8ClampedArray, tiles: Uint8Array, tile: number, pal: ArrayLike<number>, palBase: number, ox: number, oy: number, hf: boolean, vf: boolean, clear: boolean): void {
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const sx = hf ? 7 - x : x;
      const sy = vf ? 7 - y : y;
      const b = tiles[tile * 32 + sy * 4 + (sx >> 1)] ?? 0;
      const v = sx & 1 ? b >> 4 : b & 15;
      const o = ((oy + y) * 16 + ox + x) * 4;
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

/** RGBA pixels (16x16) of a map tile id in a weather (0 clear, 1 snow, 2 rain). */
export function blockPixels(kit: ArtKit, id: number, weather = 0): Uint8ClampedArray {
  const out = new Uint8ClampedArray(16 * 16 * 4);
  const pal = kit.bgPalettes[weather] ?? kit.bgPalettes[0]!;
  for (let q = 0; q < 4; q++) {
    const e = kit.blocks[id * 4 + q] ?? 0;
    putTile(out, kit.bgTiles, e & 0x3ff, pal, (e >> 12) * 16, (q & 1) * 8, (q >> 1) * 8, !!(e & 0x400), !!(e & 0x800), false);
  }
  return out;
}

/** Palette of an army (index in `ARMY_ORDER`, -1 = neutral), dimmed for units that have moved. */
export function armyPalette(kit: ArtKit, army: number, dim = false): Uint16Array {
  if (army >= 0) return kit.armyPalettes.subarray((army + (dim ? 5 : 0)) * 16, (army + (dim ? 5 : 0)) * 16 + 16);
  // Neutral buildings: Orange Star's shades turned grey (the game recolours them the same way).
  const os = kit.armyPalettes.subarray(0, 16);
  return os.map((c, i) => {
    if (i < 2 || i > 7) return c;
    const [r, g, b] = rgb555(c);
    const l = Math.min(31, Math.round(((r * 0.3 + g * 0.59 + b * 0.11) / 255) * 31 * 1.08));
    return l | (l << 5) | (l << 10);
  });
}

/** RGBA pixels (16x16) of a building sprite (colour 0 transparent). */
export function buildingPixels(kit: ArtKit, first: number, pal: ArrayLike<number>): Uint8ClampedArray {
  const out = new Uint8ClampedArray(16 * 16 * 4);
  [first, first + 1, first + 32, first + 33].forEach((t, q) => putTile(out, kit.bgTiles, t, pal, 0, (q & 1) * 8, (q >> 1) * 8, false, false, true));
  return out;
}

/** RGBA pixels (16x16) of unit sprite `n` (colour 0 transparent). */
export function spritePixels(kit: ArtKit, n: number, pal: ArrayLike<number>): Uint8ClampedArray {
  const out = new Uint8ClampedArray(16 * 16 * 4);
  for (let q = 0; q < 4; q++) putTile(out, kit.unitTiles, n * 4 + q, pal, 0, (q & 1) * 8, (q >> 1) * 8, false, false, true);
  return out;
}

const u16le = (v: number) => [v & 0xff, v >> 8];

/** Army-independent part of the sprite index rows (unit types 3..17 of sub_080261A4's table). */
const SPRITE_ROW = [0, 0, 2, 3, 4, 1, 0, 5, 6, 0, 0, 7, 8, 9, 10].flatMap(u16le);

/** Unit sprite index table: five rows of 25 halfwords (one per army), and the sheet's offset. */
function findUnitSprites(rom: GbaRom): { table: number; sheet: number } | null {
  for (let at = rom.find(SPRITE_ROW); at !== -1; at = rom.find(SPRITE_ROW, at + 1)) {
    const table = at - 6;
    if (rom.u16(table) !== 0 || rom.u16(table + 0x32 + 6) !== 0 || rom.u16(table + 0x32 + 10) !== 2) continue;
    // sub_080261A4 reads the table; the sheet is returned by `ldr r0,=sheet; bx lr` a few functions before.
    const ref = rom.find([...u16le((table + rom.base) & 0xffff), ...u16le((table + rom.base) >>> 16)]);
    if (ref === -1) continue;
    for (let f = Math.max(0, ref - 0x60) & ~1; f < ref; f += 2) {
      if (rom.u16(f) === 0x4800 && rom.u16(f + 2) === 0x4770) {
        const sheet = rom.ptrAt(f + 4);
        if (sheet !== null) return { table, sheet };
      }
    }
  }
  return null;
}

/** Map tileset: the LZ77 data a literal pool loads to 0x06008000 (BG char block 2), 768 tiles. */
function findTileset(rom: GbaRom): Uint8Array | null {
  const vram = [0x00, 0x80, 0x00, 0x06];
  for (let at = rom.find(vram); at !== -1; at = rom.find(vram, at + 1)) {
    if (at % 4) continue;
    const src = rom.ptrAt(at - 4);
    if (src === null || rom.u8(src) !== 0x10) continue;
    const data = lz77(rom, src, 0x8000);
    if (data && data.length >= 0x300 * 32) return data;
  }
  return null;
}

/** First of the army palettes: five palettes that each start with (25,25,25), white. */
function findArmyPalettes(rom: GbaRom): number | null {
  const head = [0x39, 0x67, 0xff, 0x7f];
  for (let at = rom.find(head); at !== -1; at = rom.find(head, at + 1)) {
    if (at % 2) continue;
    let ok = true;
    for (let i = 1; i < 5 && ok; i++) ok = rom.u16(at + i * 32) === 0x6739 && rom.u16(at + i * 32 + 2) === 0x7fff;
    if (ok) return at;
  }
  return null;
}

/**
 * Reads AW2's map graphics. `table` is the tile id -> terrain table found by
 * `findTileTable`, `maps` the raw tile ids of every map (to learn the autotiling).
 * Null when something is missing (another game, or a hack that moved things beyond recognition).
 */
export function readAw2Art(rom: GbaRom, table: Uint8Array, maps: [Uint16Array, number, number][]): ArtKit | null {
  const tableAt = rom.find(table);
  const bgTiles = findTileset(rom);
  const sprites = findUnitSprites(rom);
  const armies = findArmyPalettes(rom);
  if (tableAt < 0x2300 || !bgTiles || !sprites || armies === null) return null;
  const blocksAt = tableAt - 0x2000;
  const blocks = new Uint16Array(0x400 * 4);
  for (let i = 0; i < blocks.length; i++) blocks[i] = rom.u16(blocksAt + i * 2);
  // The plain block (id 1) must point into the tileset.
  if ((blocks[4]! & 0x3ff) >= 0x300) return null;
  const pal = (at: number, n: number) => {
    const p = new Uint16Array(n);
    for (let i = 0; i < n; i++) p[i] = rom.u16(at + i * 2);
    return p;
  };
  // Clear, rain and snow follow each other before the blocks; the kit keeps clear, snow, rain.
  const bgPalettes = [pal(blocksAt - 0x300, 128), pal(blocksAt - 0x100, 128), pal(blocksAt - 0x200, 128)];

  const units: Partial<Record<UnitTypeId, number[]>> = {};
  let count = 0;
  for (let type = 1; type < 25; type++) {
    const id = UNITS[type];
    if (!id) continue;
    const row = ARMY_ORDER.map((_, a) => rom.u16(sprites.table + a * 0x32 + type * 2));
    // Index 0 also means "no sprite" (types AW2 does not have); the Md Tank really is sprite 0.
    if (row.every((n) => n === 0) && id !== 'mdTank') continue;
    units[id] = row;
    count = Math.max(count, ...row);
  }
  count++;
  const frames = [0, count, count * 2];
  const unitTiles = rom.bytes.slice(sprites.sheet, sprites.sheet + frames.length * count * 4 * 32);

  // Property sprites (0x280..): one 16x16 drawing per column pair, a second one below it.
  const b = (col: number, low = false) => 0x280 + col * 2 + (low ? 64 : 0);
  const buildings: Record<string, number> = {
    lab: b(0),
    base: b(1),
    city: b(2),
    airport: b(3),
    port: b(4),
    silo: b(5),
    siloUsed: b(5, true),
    'hq:orangeStar': b(6),
    'hq:blueMoon': b(6, true),
    'hq:greenEarth': b(7),
    'hq:yellowComet': b(7, true),
    'hq:blackHole': b(8),
  };

  const learner = new AutotileLearner(table);
  for (const [ids, w, h] of maps) learner.add(ids, w, h);
  return {
    game: 'aw2',
    version: ART_VERSION,
    bgTiles,
    blocks,
    bgPalettes,
    armyPalettes: pal(armies, 160),
    buildings,
    unitTiles,
    units,
    frames,
    autotile: learner.result(),
  };
}
