import { ARMY_ORDER, type ArtKit } from './art.js';
import { composeSideCannons } from './blackcannon.js';
import { lz77, u16s, u32le, type GbaRom } from './bytes.js';

/**
 * AW2's map structures (minicannons, laser, Black Cannons, Death Ray, factory, volcano) and
 * properties (HQ, base, city, airport, port, lab, silos). Their map cells are plain blocks: the game
 * lays sprites over the ground. US addresses:
 * - func 0x0803F990 draws the 16x32 ones by terrain code (21-24 minicannon down, up, left, right;
 *   25 laser) from the map object tiles (0x080CFFC4, the properties' sprites first; copied to OBJ
 *   tile 0x48 by func 0x0803F5E4), sprite models 0x0849F9C0-0x0849F9E0. The same function draws
 *   the properties (6 city, 8 HQ, 10 airport, 11 port, 14 base, 17 silo, 18 used silo, 20 lab) as
 *   OBJ sprites too, through func 0x0803F908 (OBJ palette 8 + owner slot), models 0x0849F980-0x0849F9B8
 *   and 0x0849F9E8-0x0849FA00 (HQs): the tiles 0x280.. of the map tileset repeat only some of them;
 * - func 0x0803FC28 draws the big ones of the object list (0x02028360): the 48x48 Black Cannon
 *   (model 0x0849FA22 facing down, 0x0849FA08 up) and its wreck (0x0849FA3C), the Death Ray in a
 *   cannon's tiles, the 48x64 factory (0x0849FA9A), the 64x64 volcano (0x0849FA56);
 * - func 0x0803F5E4 copies the map object tiles to OBJ VRAM and, for each player slot, the 16x32 HQ
 *   sprite of that slot's army (8 tiles, `(army - 1) * 0x100` bytes into a 5-sprite sheet; func
 *   0x0803F6BC copies the same sprite for the terrain panel). Its argument is the weather: 1 (snow)
 *   takes the second set (0x080D0B44) and the HQs after it (0x080D1BC4), every other weather the first
 *   set (0x080CFFC4) and the HQs 0x080D16C4, which follow the second set;
 * - func 0x0803FD80 unpacks their tiles (LZ77: wreck and cannons 0x080D24E0, Death Ray
 *   0x080D2AE8, factory 0x080D22C4, volcano 0x080D3268) behind the small ones.
 * Colours (func 0x0803F80C loads OBJ palettes 8..12 with the row of each slot's army, 13 with the grey
 * one): the table by army at 0x080D3EE4 holds neutral, then Orange Star .. Black Hole, a grey row, and
 * the volcano's (0x080D3FC4, copied to palette 12). A structure takes OBJ palette 8 + the player Black Hole is
 * (sub_08027198), 13 when Black Hole does not play. Everything is reached through the literal pools
 * of those loaders, in either build.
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
/** The map object tiles: two sets one after the other (the second is the snow weather's), then the HQs of each. */
const SMALL_BYTES = 0xb80;
const HQ_BYTES = 0x500;
/** One HQ sprite per army, `ARMY_ORDER` order: 16x32, so eight tiles; every property is drawn in a box of as many. */
const HQ_TILES = 8;
/**
 * The properties' sprites in a set: [first tile, tiles], from the models 0x0849F980.. (tile = the model's
 * attr2 tile, the set being copied to OBJ tile 0x48). A 16x32 model reaches into the cell above; the
 * 16x16 ones (the used silo) stand on the cell alone. The owned base's first tile is a smoke puff the
 * game animates from 0x080D20C4 (func 0x0803F8E0); the neutral base is its lower half.
 */
const PROPERTY_SPRITES: Record<string, [number, number]> = {
  city: [0x20, 8],
  airport: [0x08, 8],
  port: [0x10, 8],
  lab: [0x48, 8],
  base: [0x00, 8],
  silo: [0x50, 8],
  siloUsed: [0x58, 4],
};
/** Colour rows of the table by army (0x080D3EE4): neutral, then `ARMY_ORDER`, 16 colours each; the volcano's row is the eighth. */
const ARMY_ROWS = 6;
/** Tiles of a 48x48 drawing, and of the factory's and the volcano's. */
const SQUARE_TILES = 36;
const SQUARE_SIZE = 48;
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
  /** The second set of map object tiles, which the game uses when it snows. */
  snow: Uint8Array;
  /** The five armies' HQ sprites, one after the other, and the snowy ones. */
  hqs: Uint8Array;
  snowHqs: Uint8Array;
  /** The wreck, the Black Cannon facing down, then up. */
  cannons: Uint8Array;
  deathray: Uint8Array;
  factory: Uint8Array;
  volcano: Uint8Array;
  /** Rows of 16 colours: Black Hole's, without Black Hole, the volcano's. */
  palette: Uint16Array;
  /** The rows of 16 colours of the properties: neutral, then the five armies. */
  armies: Uint16Array;
}

function findSources(rom: GbaRom): Sources | null {
  const found: Partial<Sources> = {};
  for (const at of rom.findAll(OBJ_POOL)) {
    if (at % 4 || at < 12) continue;
    // func 0x0803F5E4's pool: the snowy set and its HQs; the first set is right before the second, its HQs between the sets' ends.
    const [second, snowHqs] = [rom.ptrAt(at - 8), rom.ptrAt(at - 4)];
    if (second !== null && snowHqs !== null && snowHqs - second === SMALL_BYTES + HQ_BYTES && second >= SMALL_BYTES) {
      const hqs = snowHqs - HQ_BYTES;
      found.small = rom.bytes.subarray(second - SMALL_BYTES, second);
      found.snow = rom.bytes.subarray(second, second + SMALL_BYTES);
      found.hqs = rom.bytes.subarray(hqs, snowHqs);
      found.snowHqs = rom.bytes.subarray(snowHqs, snowHqs + HQ_BYTES);
    }
    // func 0x0803FD80's pools: cannons, mask, base, Death Ray; then factory, volcano, its palette, mask, base.
    const cannons = tilesAt(rom, at - 4, SQUARE_TILES * 3);
    const deathray = tilesAt(rom, at + 8, SQUARE_TILES);
    if (cannons && deathray) Object.assign(found, { cannons, deathray });
    const factory = tilesAt(rom, at - 12, FACTORY_TILES);
    const volcano = tilesAt(rom, at - 8, VOLCANO_TILES);
    const colours = rom.ptrAt(at - 4);
    // The volcano's row follows Black Hole's and the one without Black Hole in the table by army.
    if (factory && volcano && colours !== null && colours >= (ARMY_ROWS + 1) * 32) {
      const rows = (first: number, count: number) => u16s(rom.bytes, colours - first * 32, count * 16).map((c) => c & 0x7fff);
      Object.assign(found, { factory, volcano, palette: rows(2, 3), armies: rows(ARMY_ROWS + 1, ARMY_ROWS) });
    }
  }
  const { small, snow, hqs, snowHqs, cannons, deathray, factory, volcano, palette, armies } = found;
  return small && snow && hqs && snowHqs && cannons && deathray && factory && volcano && palette && armies ? { small, snow, hqs, snowHqs, cannons, deathray, factory, volcano, palette, armies } : null;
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

  /** The tiles of a drawing added before, in rows. */
  drawing(key: string): Uint8Array {
    const [first, , w, h] = this.structures[key] ?? [0, 0, 0, 0];
    return this.tiles().subarray(first * 32, (first + (w * h) / 64) * 32);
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

/** The Black Cannon's two sides, composed from its two drawings; after every drawing of the ROM, whose tiles keep their places. */
function addSideCannons(sheet: Sheet): void {
  const sides = composeSideCannons(sheet.drawing('blackCannon:down'), sheet.drawing('blackCannon:up'), SQUARE_SIZE);
  if (!sides) return;
  // Already in rows, unlike the ROM's pieces.
  const whole: Piece[] = [[0, 0, SQUARE_SIZE / 8, SQUARE_SIZE / 8]];
  sheet.add('blackCannon:left', sides.left, 0, whole, 0);
  sheet.add('blackCannon:right', sides.right, 0, whole, 0);
}

/** What AW2 draws as sprites over its plain ground. */
export interface Aw2Objects extends Pick<ArtKit, 'structures' | 'structureSheet'> {
  /**
   * The properties' 16x32 sprites (`HQ_TILES` 4bpp tiles in rows of two) by `tallBuildings` key
   * (`hq:army`, `city`, ...), in clear weather and in snow (the same keys in the same order), to be
   * drawn in their owner's colours.
   */
  properties: { clear: [string, Uint8Array][]; snow: [string, Uint8Array][] };
  /** The owners' colours: 16 per row, neutral then `ARMY_ORDER`. */
  propertyPalettes: Uint16Array;
}

/** The sprites of the properties in one weather's object tiles and HQs, each in a box of `HQ_TILES` tiles. */
function propertySprites(set: Uint8Array, hqs: Uint8Array): [string, Uint8Array][] {
  const box = HQ_TILES * 32;
  const heads = ARMY_ORDER.map((army, a): [string, Uint8Array] => [`hq:${army}`, hqs.slice(a * box, (a + 1) * box)]);
  const others = Object.entries(PROPERTY_SPRITES).map(([kind, [first, tiles]]): [string, Uint8Array] => {
    // A 16x16 sprite stands on its cell: the top of its box stays empty.
    const sprite = new Uint8Array(box);
    sprite.set(set.subarray(first * 32, (first + tiles) * 32), box - tiles * 32);
    return [kind, sprite];
  });
  return [...heads, ...others];
}

/** AW2's structure and property drawings (`ArtKit.structures`, `structureSheet`, `tallBuildings`); null when a loader is not found (another game, a hack). */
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
  addSideCannons(sheet);
  const properties = { clear: propertySprites(src.small, src.hqs), snow: propertySprites(src.snow, src.snowHqs) };
  return { structures: sheet.structures, structureSheet: { tiles: sheet.tiles(), palette: src.palette }, properties, propertyPalettes: src.armies };
}
