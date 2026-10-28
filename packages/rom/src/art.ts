import type { BattleFace } from './battle.js';
import { isProperty, type GameId, type TerrainId, type UnitTypeId } from '@awm/engine';
import { GbaRom, lz77 } from './bytes.js';
import { ARMIES, TERRAIN_CODE_OF, UNITS } from './gba.js';
import { lz77File, type NdsRom } from './nds.js';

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
 *
 * AW1 (`readAw1Art`): same tileset and block formats with the block quarters in
 * another order; units are background tiles copied frame by frame; buildings
 * are 16x32 sprites (`tallBuildings`, like Dual Strike's, with snowy ones).
 *
 * Dual Strike (`readDsArt`): the map is drawn in 3D from 16x16 textures, cut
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
  /**
   * Dual Strike: 16x32 drawings standing on map tile ids (reaching into the
   * tile above): [first `bgTiles` tile of 2x4 tiles in rows, palette].
   */
  tall?: Record<number, [number, number]>;
  /**
   * Dual Strike and AW1: 16x32 building drawings, keys kind, `hq:army` or `kind:neutral`:
   * [first tile, palette of the neutral one]; an army's is that palette + its index + 1.
   */
  tallBuildings?: Record<string, [number, number]>;
  /** AW1: tiles from a building drawing to its snowy one (`tallBuildings`). */
  tallSnow?: number;
  /** Unit sprite size in pixels (16; Dual Strike 32, drawn at tile size). */
  unitSize?: number;
  /**
   * Dual Strike: structure drawings [first tile, palette, width, height in
   * pixels], keys type or `type:facing`, and `destroyed`; they stand on the
   * bottom of the footprint, centred.
   */
  structures?: Record<string, [number, number, number, number]>;
  /**
   * AW1 / AW2: dialogue pictures by face id without the game ("nell", "soldier:blueMoon"), by
   * mood (Dual Strike's are in its `BattleKit`).
   */
  portraits?: Record<string, BattleFace>;
}

export const ART_VERSION = 2;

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

  add(ids: ArrayLike<number>, w: number, h: number): void {
    const codeAt = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : this.table[ids[y * w + x]! & this.mask]! & 0x1f);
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
  for (let i = 0; i < w * h; i++) {
    const t = terrainAt(i);
    // Dual Strike has a com tower of its own (code 22).
    codes[i] = t === 'comTower' && kit.game === 'awds' ? 22 : (TERRAIN_CODE_OF[t] ?? 1);
  }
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

/** RGBA pixels (`kit.unitSize` square, 16 by default) of unit sprite `n` (colour 0 transparent). */
export function spritePixels(kit: ArtKit, n: number, pal: ArrayLike<number>): Uint8ClampedArray {
  const size = kit.unitSize ?? 16;
  const side = size / 8;
  const out = new Uint8ClampedArray(size * size * 4);
  for (let q = 0; q < side * side; q++) putTile(out, kit.unitTiles, n * side * side + q, pal, 0, (q % side) * 8, Math.floor(q / side) * 8, false, false, true, size);
  return out;
}

/** RGBA pixels (16x32, or `w`x`h`) of a Dual Strike drawing, tiles in rows, in BG palette `palette` (colour 0 transparent). */
export function tallPixels(kit: ArtKit, first: number, palette: number, w = 16, h = 32): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  const cols = w / 8;
  for (let q = 0; q < (w * h) / 64; q++) putTile(out, kit.bgTiles, first + q, kit.bgPalettes[0]!, palette * 16, (q % cols) * 8, Math.floor(q / cols) * 8, false, false, true, w);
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

/** AW1 unit sprite rows, unit types 3..24: the same for every army (only infantry and mech differ). */
const AW1_SPRITE_ROW = [0, 0, 1, 2, 3, 0, 0, 4, 5, 0, 0, 6, 7, 8, 9, 0, 10, 11, 12, 13, 14, 15].flatMap(u16le);

/**
 * Reads AW1's map graphics (see `readAw2Art`). Everything is found by content or
 * through the literal pools that point at it:
 * - unit sprite table: six rows of 25 halfwords (row 0 empty, then one per army),
 *   followed in a literal pool by the first of the three frame sheets (26 sprites each,
 *   copied one after the other to 0x06003EC0 by func 0x0801FA68);
 * - blocks (0x400 x 4 entries, quarters top left, bottom left, top right, bottom right)
 *   after 0x02014340 in a literal pool (0x0802155C);
 * - weather palettes: table of (pointer, flags) pairs, clear then snow then rain 0x100 apart;
 * - army palettes: ten palettes (five armies, then dimmed) starting with 0x6739 | 0x8000, white.
 */
export function readAw1Art(rom: GbaRom, table: Uint8Array, maps: [Uint16Array, number, number][]): ArtKit | null {
  const bgTiles = findTileset(rom);
  if (!bgTiles) return null;
  let spriteTable = -1;
  for (let at = rom.find(AW1_SPRITE_ROW); at !== -1 && spriteTable < 0; at = rom.find(AW1_SPRITE_ROW, at + 1)) {
    const t = at - 0x32 - 6;
    if (t >= 0 && rom.u16(t) === 0 && rom.u16(t + 0x32 * 2 + 2) === 18 && rom.u16(t + 0x32 + 4) === 17) spriteTable = t;
  }
  if (spriteTable < 0) return null;
  const sheet = poolNext(rom, spriteTable + rom.base);
  // Several pools hold 0x02014340: the blocks are the one whose entries all point into the tileset.
  const blocksAt = poolNext(rom, 0x02014340, (p) => {
    for (let i = 0; i < 0x1000; i++) if ((rom.u16(p + i * 2) & 0x3ff) >= 0x300) return false;
    return true;
  });
  let clear = -1;
  for (let at = rom.find([0x81, 0, 0, 0]); at !== -1 && clear < 0; at = rom.find([0x81, 0, 0, 0], at + 1)) {
    const p = at >= 4 && at % 4 === 0 ? rom.ptrAt(at - 4) : null;
    if (p !== null && rom.ptrAt(at + 4) === p + 0x100 && rom.ptrAt(at + 12) === p + 0x200) clear = p;
  }
  const armies = rom.find([0x39, 0xe7, 0xff, 0x7f]);
  if (sheet === null || blocksAt === null || clear < 0 || armies < 0 || armies % 2) return null;
  const blocks = new Uint16Array(0x400 * 4);
  for (let i = 0; i < 0x400; i++) {
    // Stored top left, bottom left, top right, bottom right; the kit keeps rows.
    const q = [0, 2, 1, 3].map((k) => rom.u16(blocksAt + (i * 4 + k) * 2));
    blocks.set(q, i * 4);
  }
  if ((blocks[4]! & 0x3ff) >= 0x300) return null;
  const pal = (at: number, n: number) => {
    const p = new Uint16Array(n);
    for (let i = 0; i < n; i++) p[i] = rom.u16(at + i * 2) & 0x7fff;
    return p;
  };
  const units: Partial<Record<UnitTypeId, number[]>> = {};
  let count = 0;
  for (let type = 1; type < 25; type++) {
    const id = UNITS[type];
    if (!id) continue;
    const row = ARMY_ORDER.map((_, a) => rom.u16(spriteTable + (a + 1) * 0x32 + type * 2));
    if (row.every((n) => n === 0) && id !== 'mdTank') continue;
    units[id] = row;
    count = Math.max(count, ...row);
  }
  count++;
  const frames = [0, count, count * 2];
  const learner = new AutotileLearner(table);
  for (const [ids, w, h] of maps) learner.add(ids, w, h);
  const autotile = learner.result();
  const bgPalettes = [pal(clear, 128), pal(clear + 0x100, 128), pal(clear + 0x200, 128)];
  const found = readAw1Buildings(rom);
  let tiles = bgTiles;
  let tallBuildings: Record<string, [number, number]> | undefined;
  if (found) {
    // The drawings follow the map tiles (clear, then snow), their palettes the terrain's (8: neutral, 9..: armies).
    const first = bgTiles.length >> 5;
    tiles = new Uint8Array(bgTiles.length + found.tiles.length);
    tiles.set(bgTiles);
    tiles.set(found.tiles, bgTiles.length);
    bgPalettes.forEach((p, w) => {
      bgPalettes[w] = new Uint16Array(128 + found.palettes.length);
      bgPalettes[w]!.set(p);
      bgPalettes[w]!.set(found.palettes, 128);
    });
    tallBuildings = {};
    for (const [k, t] of Object.entries(AW1_BUILDING_TILES)) tallBuildings[k] = [first + t, 8];
  } else {
    // Without the drawings, the property blocks' mark goes: the built-in badge goes over a plain instead.
    const props = new Set(Object.entries(TERRAIN_CODE_OF).filter(([t]) => isProperty(t as TerrainId)).map(([, c]) => String(c)));
    for (const k of Object.keys(autotile)) if (props.has(k.split(/[:|]/)[0]!)) delete autotile[k];
    for (const c of props) autotile[c] = autotile['1']!;
  }
  return {
    game: 'aw1',
    version: ART_VERSION,
    bgTiles: tiles,
    blocks,
    bgPalettes,
    armyPalettes: pal(armies, 160),
    buildings: {},
    ...(tallBuildings && found ? { tallBuildings, tallSnow: found.snow } : {}),
    unitTiles: rom.bytes.slice(sheet, sheet + frames.length * count * 4 * 32),
    units,
    frames,
    autotile,
  };
}

/**
 * AW1's buildings are 16x32 OBJ sprites standing on their tile (func 0x080222FC, templates at
 * 0x08285DEC: tile offsets below, OBJ palette 8 + owner slot). Their 112 tiles (2x4 per drawing,
 * in rows) are copied to 0x060106C0 by func 0x08035248, which takes the snow ones 0xE00 bytes
 * further. Owned bases smoke, neutral ones do not.
 */
const AW1_BUILDING_TILES: Record<string, number> = {
  'hq:orangeStar': 0x00,
  'hq:blueMoon': 0x08,
  'hq:greenEarth': 0x10,
  'hq:yellowComet': 0x18,
  'hq:blackHole': 0x20,
  city: 0x28,
  airport: 0x30,
  port: 0x38,
  'base:neutral': 0x60,
  base: 0x68,
};

/** AW1's building drawings (clear then snow tiles) and their palettes (neutral, then `ARMY_ORDER`). */
function readAw1Buildings(rom: GbaRom): { tiles: Uint8Array; snow: number; palettes: Uint16Array } | null {
  // func 0x08035248's pool: the sheet, then its place in OBJ VRAM.
  const vram = [0xc0, 0x06, 0x01, 0x06];
  let sheet = -1;
  for (let at = rom.find(vram); at !== -1 && sheet < 0; at = rom.find(vram, at + 1)) {
    const p = at % 4 === 0 ? rom.ptrAt(at - 4) : null;
    if (p !== null && p + 0x1c00 <= rom.size) sheet = p;
  }
  // Six palettes (neutral, then the five armies) sharing colours 8..11.
  const mid = [0xca, 0x0d, 0x53, 0xe6, 0xff, 0x7f, 0x6c, 0xca];
  let pals = -1;
  for (let at = rom.find(mid); at !== -1 && pals < 0; at = rom.find(mid, at + 1)) {
    const p = at - 16;
    if (p % 2 || p < 0) continue;
    let ok = true;
    for (let i = 1; i < 6 && ok; i++) ok = rom.u16(p + i * 32 + 16) === 0xdca && rom.u16(p + i * 32 + 22) === 0xca6c;
    if (ok && rom.u16(p) === rom.u16(p + 32)) pals = p;
  }
  if (sheet < 0 || pals < 0) return null;
  const palettes = new Uint16Array(6 * 16);
  for (let i = 0; i < palettes.length; i++) palettes[i] = rom.u16(pals + i * 2) & 0x7fff;
  return { tiles: rom.bytes.slice(sheet, sheet + 0x1c00), snow: 0x70, palettes };
}

/** In a literal pool, the first ROM pointer following the word `value` that passes `ok` (offset in the ROM), or null. */
function poolNext(rom: GbaRom, value: number, ok: (p: number) => boolean = () => true): number | null {
  const word = [...u16le(value & 0xffff), ...u16le(value >>> 16)];
  for (let at = rom.find(word); at !== -1; at = rom.find(word, at + 1)) {
    if (at % 4) continue;
    const p = rom.ptrAt(at + 4);
    if (p !== null && p + 0x2000 <= rom.size && ok(p)) return p;
  }
  return null;
}

/** Terrain palettes (data_02157ae4) start: 32 u16, then the tall kinds and the 480 tile models. */
const DS_TERRAIN_PALETTES = [0, 4, 2, 0, 4, 3, 6, 2, 6, 4, 6, 6, 3, 2, 6, 1].flatMap(u16le);
/** Army style row of the unit textures (gUnit3dTextureBlocks, ITCM), from unit type 4 on. */
const DS_UNIT_ROW = [17, 1, 2, 3, 16, 18, 4, 5, 19, 20, 6, 7, 8, 9, 21, 10, 11, 12, 13, 14, 15, 22, 23].flatMap((v) => [...u16le(v), 0, 0]);
/** First colours of Orange Star's unit palette (gArmyPalettes, 10 rows: the five armies, then dimmed). */
const DS_ARMY_PALETTE = [0xd1, 0x3e, 0xff, 0x7f, 0x3f, 0x43, 0x7f, 0x3a];
/** Images below this number are 16x32 (Map3d_DrawMapTile); the others 16x16, 79 being plain ground. */
const DS_FLAT_FIRST = 79;

/** Cuts a linear 4bpp texture (`width` pixels wide) into 8x8 tiles, row by row. */
function textureTiles(px: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array((width * height) / 2);
  const cols = width / 8;
  let o = 0;
  for (let ty = 0; ty < height / 8; ty++) {
    for (let tx = 0; tx < cols; tx++) {
      for (let r = 0; r < 8; r++) {
        const at = ((ty * 8 + r) * width + tx * 8) / 2;
        out.set(px.subarray(at, at + 4), o);
        o += 4;
      }
    }
  }
  return out;
}

/** Cuts every `w`x`h` image of a texture file into tiles. */
function textureImages(px: Uint8Array, w: number, h: number): Uint8Array {
  const size = (w * h) / 2;
  const n = Math.floor(px.length / size);
  const out = new Uint8Array(n * size);
  for (let i = 0; i < n; i++) out.set(textureTiles(px.subarray(i * size, (i + 1) * size), w, h), i * size);
  return out;
}

/**
 * Dual Strike map graphics (sturmds decompilation: MapGfx_LoadTextures,
 * Map3d_LoadTextures, Map3d_DrawMapTile, Unit3d_GetTextureOffset). The map is
 * drawn in 3D from /bmap textures: 79 drawings of 16x32 (/bmap/015: mountains,
 * woods, buildings, standing on plain ground) then 16x16 ones (/bmap/00c, and
 * /bmap/020 for the animated sea and shores), each map tile code picking one
 * (data_02157bc4) in its terrain's palette (data_02157ae4, plus the owner's
 * army for buildings) of /bmap/00e. HQs come from one file per army
 * (/bmap/017-01b). Units are 32x32 (/bmap/01d-01f, three frames) drawn at tile size.
 */
export function readDsArt(nds: NdsRom, table: Uint8Array, maps: [Uint16Array, number, number][]): ArtKit | null {
  const arm9 = nds.arm9();
  const file = (name: string) => {
    const raw = nds.file(`bmap/${name}`);
    return raw && (raw[0] === 0x10 ? lz77File(raw) : raw);
  };
  const tallPx = file('015');
  const flatPx = file('00c');
  const animPx = file('020');
  const palPx = file('00e');
  const frames = ['01d', '01e', '01f'].map(file);
  const hqs = ['017', '018', '019', '01a', '01b'].map(file);
  const tp = arm9.find(DS_TERRAIN_PALETTES);
  const unitRow = arm9.find(DS_UNIT_ROW);
  const armies = arm9.find(DS_ARMY_PALETTE);
  if (!tallPx || !flatPx || !animPx || !palPx || frames.some((f) => !f) || hqs.some((f) => !f) || tp < 0 || unitRow < 16 || armies < 0) return null;
  const terrainPal = (code: number) => arm9.u16(tp + code * 2);
  const tallKind = (g: number) => arm9.u8(tp + 0x40 + g * 2);
  const model = (cell: number) => (cell < 480 ? arm9.u16(tp + 0xe0 + cell * 2) & 0x3fff : DS_FLAT_FIRST);

  // Tiles: the flat drawings (4 tiles each), then the tall ones (8), then the HQs (8).
  const flat = textureImages(Uint8Array.from([...flatPx, ...animPx]), 16, 16);
  const flatCount = flat.length / 128;
  const tallFirst = flatCount * 4;
  const tall = textureImages(tallPx.subarray(0, DS_FLAT_FIRST * 256), 16, 32);
  const hqFirst = tallFirst + DS_FLAT_FIRST * 8;
  // Map objects (Black Cannon, Black Obelisk, volcano...): 64x64 over 8 drawing slots, from these slots.
  const OBJECTS = [23, 31, 39, 47, 55, 63, 71];
  const objFirst = hqFirst + 5 * 8;
  const bgTiles = new Uint8Array((objFirst + OBJECTS.length * 64) * 32);
  OBJECTS.forEach((g, i) => bgTiles.set(textureTiles(tallPx.subarray(g * 256, g * 256 + 2048), 64, 64), (objFirst + i * 64) * 32));
  bgTiles.set(flat);
  bgTiles.set(tall, tallFirst * 32);
  hqs.forEach((h, a) => bgTiles.set(textureTiles(h!.subarray(0, 256), 16, 32), (hqFirst + a * 8) * 32));
  const flatTile = (g: number) => (g - DS_FLAT_FIRST < flatCount ? (g - DS_FLAT_FIRST) * 4 : 0);

  // Blocks per tile code: the flat drawing, or plain ground under a tall one.
  const blocks = new Uint16Array(0x400 * 4);
  const tallOn: Record<number, [number, number]> = {};
  const tallBuildings: Record<string, [number, number]> = {};
  for (let cell = 0; cell < 0x400; cell++) {
    const code = (table[cell] ?? 0) & 0x1f;
    const g = model(cell);
    const ground = g < DS_FLAT_FIRST ? DS_FLAT_FIRST : g;
    const pal = g < DS_FLAT_FIRST ? terrainPal(1) : terrainPal(code);
    const first = flatTile(ground);
    for (let q = 0; q < 4; q++) blocks[cell * 4 + q] = (first + q) | (pal << 12);
    if (g >= DS_FLAT_FIRST) continue;
    const owned = tallKind(g) === 0 && PROPERTY_CODES.has(code);
    if (owned) {
      // Buildings take their owner's colours: the theme draws them by kind (HQs by army).
      const kind = DS_TERRAINS[code];
      if (kind && kind !== 'hq' && !tallBuildings[kind]) tallBuildings[kind] = [tallFirst + g * 8, terrainPal(code)];
    } else if (tallKind(g) !== 2) tallOn[cell] = [tallFirst + g * 8, terrainPal(code)];
  }
  ARMY_ORDER.forEach((army, a) => (tallBuildings[`hq:${army}`] = [hqFirst + a * 8, terrainPal(8)]));
  // Structures by the codes that stand for them (the owner bits give the facing: down, up, left, right).
  const structures: Record<string, [number, number, number, number]> = {};
  const FACING = ['down', 'up', 'left', 'right'];
  const KINDS: Record<number, [string, boolean]> = { 21: ['minicannon', true], 23: ['blackCrystal', false], 26: ['blackCannon', true], 28: ['volcano', false], 29: ['blackObelisk', false] };
  for (let cell = 0; cell < 480; cell++) {
    const code = (table[cell] ?? 0) & 0x1f;
    const k = KINDS[code];
    const g = model(cell);
    if (!k || g >= DS_FLAT_FIRST) continue;
    const key = k[1] ? `${k[0]}:${FACING[(table[cell] ?? 0) >> 5]}` : k[0];
    const obj = OBJECTS.indexOf(g);
    if (!structures[key]) structures[key] = obj >= 0 ? [objFirst + obj * 64, terrainPal(code), 64, 64] : [tallFirst + g * 8, terrainPal(code), 16, 32];
  }
  structures.destroyed = [objFirst + OBJECTS.indexOf(39) * 64, terrainPal(26), 64, 64];

  const palette = new Uint16Array(256);
  for (let i = 0; i < Math.min(256, palPx.length / 2); i++) palette[i] = (palPx[i * 2]! | (palPx[i * 2 + 1]! << 8)) & 0x7fff;
  const armyPalettes = new Uint16Array(160);
  for (let i = 0; i < 160; i++) armyPalettes[i] = arm9.u16(armies + i * 2) & 0x7fff;

  // Units: 34 32x32 drawings per frame; the texture block of each type, by army style (rows 1-5).
  const rows = unitRow - 16;
  const units: Partial<Record<UnitTypeId, number[]>> = {};
  for (let type = 1; type < UNITS.length; type++) {
    const id = UNITS[type];
    if (id) units[id] = ARMY_ORDER.map((_, a) => arm9.u32(rows + (a + 1) * 108 + type * 4));
  }
  const perFrame = frames[0]!.length / 512;
  const unitTiles = new Uint8Array(perFrame * 3 * 512);
  frames.forEach((f, i) => unitTiles.set(textureImages(f!.subarray(0, perFrame * 512), 32, 32), i * perFrame * 512));

  const learner = new AutotileLearner(table, 0x3ff);
  for (const [ids, w, h] of maps) learner.add(ids.map((c) => c & 0x3ff), w, h);
  const autotile = learner.result();
  // Buildings are drawn by kind and owner over plain ground: their codes all draw the ground.
  for (const k of Object.keys(autotile)) if (PROPERTY_CODES.has(Number(k.split(/[:|]/)[0]))) delete autotile[k];
  for (const c of PROPERTY_CODES) autotile[String(c)] = autotile['1']!;
  return {
    game: 'awds',
    version: ART_VERSION,
    bgTiles,
    blocks,
    bgPalettes: [palette, palette, palette],
    armyPalettes,
    buildings: {},
    unitTiles,
    units,
    frames: [0, perFrame, perFrame * 2],
    autotile,
    tall: tallOn,
    tallBuildings,
    unitSize: 32,
    structures,
  };
}

/** Dual Strike terrain codes of the buildings (owner colours), and their kinds. */
const DS_TERRAINS: Partial<Record<number, TerrainId>> = { 6: 'city', 8: 'hq', 10: 'airport', 11: 'port', 14: 'base', 17: 'silo', 18: 'siloUsed', 20: 'lab', 22: 'comTower' };
const PROPERTY_CODES = new Set([6, 8, 10, 11, 14, 20, 22]);
