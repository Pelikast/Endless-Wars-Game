import type { GrandBoltArt } from './art.js';
import { textureTiles } from './dstexture.js';

/**
 * The Grand Bolt of Means to an End (map 0xF8), which Dual Strike draws as ground. For that map
 * alone the game reads its own tile table (/bmap/002: many sea and river codes become the Bolt),
 * its own tile models (the table right after `data_02157bc4`, picked at US 0x02172D6C), the Bolt's
 * drawings in place of the animated sea's (`Map3d_LoadTextures`, US 0x020F8D40: /bmap/024-026,
 * three frames of 48 drawings) and its own palette (US 0x020F9254: /bmap/014, the desert's with
 * the Bolt's colours in the sea's row). The picture is one quarter drawn four times: the models
 * carry flip bits.
 */

/** Terrain codes of /bmap/002: a weak point of the Bolt, and its body. */
const WEAK_POINT = 24;
const BODY = 27;
/** The Bolt's terrain codes: its tiles are drawn from its own picture, never from the map's blocks. */
export const GRAND_BOLT_CODES: ReadonlySet<number> = new Set([WEAK_POINT, BODY]);
/** The tile code a destroyed weak point takes, with the body's terrain (US 0x020ED86C). */
const DESTROYED_CODE = 0x17a;
/** Model bits: the drawing mirrored, and upside down. */
const MIRRORED = 0x4000;
const UPSIDE_DOWN = 0x8000;
/** A 16x16 drawing: linear 4bpp. */
const DRAWING_BYTES = 128;

const codeOf = (table: Uint8Array, id: number) => (table[id & 0x3ff] ?? 0) & 0x1f;

/**
 * Whether a map is the Bolt's, read with `boltTable` (/bmap/002). The game picks the table by map
 * id; here the map is found by its weak points (a single such code also stands for river or sea
 * on a few other maps).
 */
export function isGrandBoltMap(ids: Uint16Array, boltTable: Uint8Array): boolean {
  let weakPoints = 0;
  for (const id of ids) if (codeOf(boltTable, id) === WEAK_POINT) weakPoints++;
  return weakPoints >= 2;
}

/** A 16x16 drawing turned as its model's flip bits say. */
function turned(px: Uint8Array, mirrored: boolean, upsideDown: boolean): Uint8Array {
  const out = new Uint8Array(DRAWING_BYTES);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const [sx, sy] = [mirrored ? 15 - x : x, upsideDown ? 15 - y : y];
      const b = px[sy * 8 + (sx >> 1)] ?? 0;
      const v = sx & 1 ? b >> 4 : b & 15;
      out[y * 8 + (x >> 1)]! |= x & 1 ? v << 4 : v;
    }
  }
  return out;
}

/** What the game draws the Bolt's map with. */
export interface GrandBoltSource {
  /** The map's tile codes, and its width. */
  ids: Uint16Array;
  width: number;
  /** /bmap/002: the terrain byte of a tile code on that map. */
  table: Uint8Array;
  /** The drawing of a tile code on that map, with its flip bits. */
  model: (cell: number) => number;
  /** The model of the first drawing of `texture` (the animated ones follow the flat ones). */
  firstModel: number;
  /** /bmap/024: the Bolt's drawings, 16x16 each. */
  texture: Uint8Array;
  /** A BG palette row of a terrain code in /bmap/014. */
  colours: (code: number) => Uint16Array;
}

/** The Bolt as its map lays it: one drawing per tile it covers, then a destroyed weak point's; null when a drawing is missing. */
export function readGrandBolt(src: GrandBoltSource): GrandBoltArt | null {
  const { ids, width: w, table } = src;
  const own: number[] = [];
  ids.forEach((id, i) => {
    if (GRAND_BOLT_CODES.has(codeOf(table, id))) own.push(i);
  });
  if (!own.length || codeOf(table, DESTROYED_CODE) !== BODY) return null;
  const xs = own.map((i) => i % w);
  const ys = own.map((i) => Math.floor(i / w));
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  const width = Math.max(...xs) - left + 1;
  const tiles = new Uint8Array((own.length + 1) * DRAWING_BYTES);
  const draw = (id: number, n: number): boolean => {
    const m = src.model(id & 0x3ff);
    const at = ((m & 0x3fff) - src.firstModel) * DRAWING_BYTES;
    if (at < 0 || at + DRAWING_BYTES > src.texture.length) return false;
    tiles.set(textureTiles(turned(src.texture.subarray(at, at + DRAWING_BYTES), !!(m & MIRRORED), !!(m & UPSIDE_DOWN)), 16, 16), n * DRAWING_BYTES);
    return true;
  };
  const cells = new Int16Array(width * (Math.max(...ys) - top + 1)).fill(-1);
  const weakPoints: [number, number][] = [];
  for (const [n, i] of own.entries()) {
    if (!draw(ids[i]!, n)) return null;
    const [x, y] = [(i % w) - left, Math.floor(i / w) - top];
    cells[y * width + x] = n * 4;
    if (codeOf(table, ids[i]!) === WEAK_POINT) weakPoints.push([x, y]);
  }
  if (!draw(DESTROYED_CODE, own.length)) return null;
  return { width, tiles, palette: src.colours(BODY), cells, weakPoints, destroyed: own.length * 4 };
}
