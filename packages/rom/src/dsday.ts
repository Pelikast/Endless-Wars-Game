import { codePath, followCode } from './armsig.js';
import { lz77Stream, u16s } from './bytes.js';
import { dsSuffix } from './dsmodules.js';
import { lz77File, type NdsRom } from './nds.js';
import { layoutLayer } from './ui.js';

/**
 * Dual Strike's "DAY N" banner at the start of each turn (sturmds `day_banner_*.c`): a disc on
 * background layer 0, blended over the map, with the word and the day's digits as sprites.
 * Kept on the device with the battle kit.
 */
export interface DayKit {
  /** Layer 0 laid out, 256x256 colour indices (0 clear): the allied armies' disc, then Black Hole's. */
  bands: [Uint8Array, Uint8Array];
  /** 16 colours by army (`ARMY_ORDER`), for the disc and the sprites alike. */
  palettes: Uint16Array[];
  /** 4-bit OBJ tiles: the word's 32x32 sprites in the order they are drawn, then digits 0 to 9 (16 tiles each). */
  sprites: Uint8Array;
  /**
   * How many of `sprites` spell the word, drawn on a line of their own above the digits: the
   * European build (`DayBanner_HoldUpdate`) centres the word at y 62, 32 pixels a letter, and the
   * digits at y 98. Absent: the North American "DAY", three sprites, and the digits on one line at y 80.
   */
  word?: number;
}

export const DAY_BAND_SIZE = 256;

/** `DayBanner_LoadGraphics`: the file's name and the offsets of its parts (the same in both builds up to the sprites). */
const FILE = 'ohashi/res_daycall';
const BAND_TILES = 0x0000;
const BAND_MAP = 0x0f30;
const BLACK_HOLE_TILES = 0x133c;
const BLACK_HOLE_MAP = 0x1aa8;
const PALETTES = 0x1e0c;
/** The North American sprites: "DAY" and the digits, at the end of the file. */
const SPRITE_TILES = 0x1eac;
const ARMIES = 5;
const SPRITE_BYTES = 16 * 32;
const US_SPRITES = 13;
const DIGITS = 10;
const MAP_BYTES = 0x800;
/**
 * The European build moves the sprites to `res_daycall_lang_X`: five letter sprites, then the
 * digits. Its `DayBanner_Init` (EU 0x02055088) measures the language's word from one table of
 * five strings; the function drawing a letter (EU 0x02054FB0) shows the sprite at the letter's
 * place in another table's string (its letters without repeats).
 */
const LETTER_SPRITES = 5;
const WORDS = codePath(0x66a35bab, { literal: 10 });
const LETTERS = codePath(0x090acf8d, { literal: 3 });

export function readDsDay(nds: NdsRom, lane = 0): DayKit | undefined {
  const file = nds.file(FILE);
  if (!file || file.length < PALETTES + ARMIES * 32) return undefined;
  const part = (at: number) => {
    if (file[at] !== 0x10) return null;
    const size = file[at + 1]! | (file[at + 2]! << 8) | (file[at + 3]! << 16);
    return lz77Stream(file, at + 4, size)?.data ?? null;
  };
  const [tiles, map, bhTiles, bhMap] = [BAND_TILES, BAND_MAP, BLACK_HOLE_TILES, BLACK_HOLE_MAP].map(part);
  const word = file.length > SPRITE_TILES ? null : readWord(nds, lane);
  const usSprites = word ? null : part(SPRITE_TILES);
  const sprites = word ? word.sprites : usSprites && usSprites.length >= US_SPRITES * SPRITE_BYTES ? usSprites.slice(0, US_SPRITES * SPRITE_BYTES) : null;
  if (!tiles || !map || !bhTiles || !bhMap || !sprites || map.length < MAP_BYTES || bhMap.length < MAP_BYTES) return undefined;
  // The map's palette bank is replaced by the army's (bank 1) when loaded: keep the bare index.
  const band = (t: Uint8Array, m: Uint8Array) => layoutLayer(t, m, 4, DAY_BAND_SIZE, DAY_BAND_SIZE).map((v) => v & 15);
  return {
    bands: [band(tiles, map), band(bhTiles, bhMap)],
    palettes: Array.from({ length: ARMIES }, (_, i) => u16s(file, PALETTES + i * 32, 16)),
    sprites,
    ...(word ? { word: word.letters } : {}),
  };
}

/** The European word of language `lane`: its letters' sprites in the order drawn, then the digits; null when its tables or file are not found. */
function readWord(nds: NdsRom, lane: number): { sprites: Uint8Array; letters: number } | null {
  const a = nds.arm9();
  // The strings' bytes as Latin-1 letters: only their identity matters.
  const string = (table: number | null) => {
    const ptr = table !== null && a.isPtr(table) ? a.u32(a.off(table) + lane * 4) : 0;
    return a.isPtr(ptr) ? a.cString(a.off(ptr), 16) : null;
  };
  const word = string(followCode(a, WORDS));
  const letters = string(followCode(a, LETTERS));
  const raw = nds.file(`${FILE}_lang_${dsSuffix(nds, lane)}`);
  const tiles = raw && lz77File(raw);
  if (!word?.length || !letters || !tiles || tiles.length < (LETTER_SPRITES + DIGITS) * SPRITE_BYTES) return null;
  const order = [...word].map((c) => letters.indexOf(c));
  if (order.some((i) => i < 0 || i >= LETTER_SPRITES)) return null;
  const sprites = new Uint8Array((order.length + DIGITS) * SPRITE_BYTES);
  order.forEach((i, k) => sprites.set(tiles.subarray(i * SPRITE_BYTES, (i + 1) * SPRITE_BYTES), k * SPRITE_BYTES));
  sprites.set(tiles.subarray(LETTER_SPRITES * SPRITE_BYTES, (LETTER_SPRITES + DIGITS) * SPRITE_BYTES), order.length * SPRITE_BYTES);
  return { sprites, letters: order.length };
}
