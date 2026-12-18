import type { ArtKit } from './art.js';
import { lz77, u16s, u32le, type GbaRom } from './bytes.js';

/**
 * AW2's map structures (minicannons, laser, Black Cannons, Death Ray, factory, volcano). Their map
 * cells are plain blocks: the game lays sprites over the ground. US addresses:
 * - func 0x0803F990 draws the 16x32 ones by terrain code (21-24 minicannon down, up, left, right;
 *   25 laser) from the map object tiles (0x080CFFC4, the properties' sprites first; copied to OBJ
 *   tile 0x48 by func 0x0803F5E4), sprite models 0x0849F9C0-0x0849F9E0;
 * - func 0x0803FC28 draws the big ones of the object list (0x02028360): the 48x48 Black Cannon
 *   (model 0x0849FA22 facing down, 0x0849FA08 up) and its wreck (0x0849FA3C), the Death Ray in a
 *   cannon's tiles, the 48x64 factory (0x0849FA9A), the 64x64 volcano (0x0849FA56);
 * - func 0x0803F5E4 copies the map object tiles to OBJ VRAM and, for each player slot, the 16x32 HQ
 *   sprite of that slot's army (8 tiles, `(army - 1) * 0x100` bytes into the 5-sprite sheet that
 *   follows the second set; func 0x0803F6BC copies the same sprite for the terrain panel);
 * - func 0x0803FD80 unpacks their tiles (LZ77: wreck and cannons 0x080D24E0, Death Ray
 *   0x080D2AE8, factory 0x080D22C4, volcano 0x080D3268) behind the small ones.
 * Colours (func 0x0803F908): OBJ palette 8 + the player Black Hole is (sub_08027198), a row of the
 * table by army at 0x080D3EE4; the next row, 13, when Black Hole does not play; the row after
 * (0x080D3FC4, copied to palette 12) for the volcano. Everything is reached through the literal
 * pools of those loaders, in either build.
 */

/** A sprite model's piece: where it goes in the drawing and its size, in tiles (its tiles follow each other in rows). */
type Piece = [x: number, y: number, w: number, h: number];

const TALL: Piece[] = [[0, 0, 2, 4]];
/** 32x32, 16x32 to its right, 32x16 below, 16x16 in the corner. */
const SQUARE: Piece[] = [
  [0, 0, 4, 4],
  [4, 0, 2, 4],
  [0, 4, 4, 2],
  [4, 4, 2, 2],
];
/** 32x64, then two 16x32 down its right side. */
const FACTORY: Piece[] = [
  [0, 0, 4, 8],
  [4, 0, 2, 4],
  [4, 4, 2, 4],
];
const VOLCANO: Piece[] = [[0, 0, 8, 8]];

/** The 16x32 drawings in the map object tiles: first tile by structure key. */
const SMALL: Record<string, number> = { laser: 0x18, 'minicannon:left': 0x28, 'minicannon:right': 0x30, 'minicannon:down': 0x38, 'minicannon:up': 0x40 };
/** The map object tiles: two sets one after the other (the second for func 0x0803F5E4's other mode), then the HQs of each. */
const SMALL_BYTES = 0xb80;
const HQ_BYTES = 0x500;
/** One HQ sprite per army, `ARMY_ORDER` order: 16x32, so eight tiles. */
const HQ_TILES = 8;
/** Tiles of a 48x48 drawing, and of the factory's and the volcano's. */
const SQUARE_TILES = 36;
const FACTORY_TILES = 48;
const VOLCANO_TILES = 64;

/** Every loader of sprite tiles has the tile number mask and the OBJ tile base in its literal pool. */
const OBJ_POOL = [...u32le(0x3ff), ...u32le(0x06010000)];

/** The LZ77 data a pool word points at, when it unpacks to exactly `tiles` tiles. */
function tilesAt(rom: GbaRom, pool: number, tiles: number): Uint8Array | null {
  const at = rom.ptrAt(pool);
  if (at === null || rom.u8(at) !== 0x10) return null;
  const data = lz77(rom, at, tiles * 32);
  return data && data.length === tiles * 32 ? data : null;
}

interface Sources {
  small: Uint8Array;
  /** The five armies' HQ sprites, one after the other. */
  hqs: Uint8Array;
  /** The wreck, the Black Cannon facing down, then up. */
  cannons: Uint8Array;
  deathray: Uint8Array;
  factory: Uint8Array;
  volcano: Uint8Array;
  /** Rows of 16 colours: Black Hole's, without Black Hole, the volcano's. */
  palette: Uint16Array;
}

function findSources(rom: GbaRom): Sources | null {
  const found: Partial<Sources> = {};
  for (const at of rom.findAll(OBJ_POOL)) {
    if (at % 4 || at < 12) continue;
    // func 0x0803F5E4's pool: the second set and its HQs; the first set, the default, is right before.
    const [second, hqs] = [rom.ptrAt(at - 8), rom.ptrAt(at - 4)];
    if (second !== null && hqs !== null && hqs - second === SMALL_BYTES + HQ_BYTES && second >= SMALL_BYTES) {
      found.small = rom.bytes.subarray(second - SMALL_BYTES, second);
      found.hqs = rom.bytes.subarray(hqs, hqs + HQ_BYTES);
    }
    // func 0x0803FD80's pools: cannons, mask, base, Death Ray; then factory, volcano, its palette, mask, base.
    const cannons = tilesAt(rom, at - 4, SQUARE_TILES * 3);
    const deathray = tilesAt(rom, at + 8, SQUARE_TILES);
    if (cannons && deathray) Object.assign(found, { cannons, deathray });
    const factory = tilesAt(rom, at - 12, FACTORY_TILES);
    const volcano = tilesAt(rom, at - 8, VOLCANO_TILES);
    const colours = rom.ptrAt(at - 4);
    // The volcano's row follows Black Hole's and the one without Black Hole in the table by army.
    if (factory && volcano && colours !== null && colours >= 64) Object.assign(found, { factory, volcano, palette: u16s(rom.bytes, colours - 64, 48).map((c) => c & 0x7fff) });
  }
  const { small, hqs, cannons, deathray, factory, volcano, palette } = found;
  return small && hqs && cannons && deathray && factory && volcano && palette ? { small, hqs, cannons, deathray, factory, volcano, palette } : null;
}

/** The structure drawings laid out as the kit keeps them: each one's tiles in rows, one drawing after the other. */
class Sheet {
  private readonly parts: Uint8Array[] = [];
  private count = 0;
  readonly structures: Record<string, [number, number, number, number]> = {};

  add(key: string, src: Uint8Array, first: number, pieces: Piece[], palette: number): void {
    const w = Math.max(...pieces.map(([x, , pw]) => x + pw));
    const h = Math.max(...pieces.map(([, y, , ph]) => y + ph));
    const out = new Uint8Array(w * h * 32);
    let t = first;
    for (const [px, py, pw, ph] of pieces) {
      for (let q = 0; q < pw * ph; q++, t++) out.set(src.subarray(t * 32, t * 32 + 32), ((py + Math.floor(q / pw)) * w + px + (q % pw)) * 32);
    }
    this.structures[key] = [this.count, palette, w * 8, h * 8];
    this.parts.push(out);
    this.count += w * h;
  }

  tiles(): Uint8Array {
    const all = new Uint8Array(this.count * 32);
    let o = 0;
    for (const p of this.parts) {
      all.set(p, o);
      o += p.length;
    }
    return all;
  }
}

/** What AW2 draws as sprites over its plain ground. */
export interface Aw2Objects extends Pick<ArtKit, 'structures' | 'structureSheet'> {
  /** The HQ sprite of each army (`ARMY_ORDER`): `HQ_TILES` 4bpp tiles in rows of two, to be drawn in the owner's army colours. */
  headquarters: Uint8Array[];
}

/** AW2's structure and HQ drawings (`ArtKit.structures`, `structureSheet`, `tallBuildings`); null when a loader is not found (another game, a hack). */
export function readAw2Objects(rom: GbaRom): Aw2Objects | null {
  const src = findSources(rom);
  if (!src) return null;
  const sheet = new Sheet();
  for (const [key, first] of Object.entries(SMALL)) sheet.add(key, src.small, first, TALL, 0);
  sheet.add('destroyed', src.cannons, 0, SQUARE, 0);
  sheet.add('blackCannon:down', src.cannons, SQUARE_TILES, SQUARE, 0);
  sheet.add('blackCannon:up', src.cannons, SQUARE_TILES * 2, SQUARE, 0);
  sheet.add('deathray', src.deathray, 0, SQUARE, 0);
  sheet.add('factory', src.factory, 0, FACTORY, 0);
  sheet.add('volcano', src.volcano, 0, VOLCANO, 2);
  const headquarters = Array.from({ length: HQ_BYTES / (HQ_TILES * 32) }, (_, a) => src.hqs.slice(a * HQ_TILES * 32, (a + 1) * HQ_TILES * 32));
  return { structures: sheet.structures, structureSheet: { tiles: sheet.tiles(), palette: src.palette }, headquarters };
}
