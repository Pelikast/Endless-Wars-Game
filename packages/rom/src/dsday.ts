import { lz77Stream, u16s } from './bytes.js';
import type { NdsRom } from './nds.js';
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
  /** 4-bit OBJ tiles: three 32x32 sprites of the word, then digits 0 to 9 (16 tiles each). */
  sprites: Uint8Array;
}

export const DAY_BAND_SIZE = 256;

/** `DayBanner_LoadGraphics`: the file's name and the offsets of its parts. */
const FILE = 'ohashi/res_daycall';
const BAND_TILES = 0x0000;
const BAND_MAP = 0x0f30;
const BLACK_HOLE_TILES = 0x133c;
const BLACK_HOLE_MAP = 0x1aa8;
const PALETTES = 0x1e0c;
const SPRITE_TILES = 0x1eac;
const ARMIES = 5;
const SPRITE_BYTES = 13 * 16 * 32;
const MAP_BYTES = 0x800;

export function readDsDay(nds: NdsRom): DayKit | undefined {
  const file = nds.file(FILE);
  if (!file || file.length < PALETTES + ARMIES * 32) return undefined;
  const part = (at: number) => {
    if (file[at] !== 0x10) return null;
    const size = file[at + 1]! | (file[at + 2]! << 8) | (file[at + 3]! << 16);
    return lz77Stream(file, at + 4, size)?.data ?? null;
  };
  const [tiles, map, bhTiles, bhMap, sprites] = [BAND_TILES, BAND_MAP, BLACK_HOLE_TILES, BLACK_HOLE_MAP, SPRITE_TILES].map(part);
  if (!tiles || !map || !bhTiles || !bhMap || !sprites || map.length < MAP_BYTES || bhMap.length < MAP_BYTES || sprites.length < SPRITE_BYTES) return undefined;
  // The map's palette bank is replaced by the army's (bank 1) when loaded: keep the bare index.
  const band = (t: Uint8Array, m: Uint8Array) => layoutLayer(t, m, 4, DAY_BAND_SIZE, DAY_BAND_SIZE).map((v) => v & 15);
  return {
    bands: [band(tiles, map), band(bhTiles, bhMap)],
    palettes: Array.from({ length: ARMIES }, (_, i) => u16s(file, PALETTES + i * 32, 16)),
    sprites: sprites.slice(0, SPRITE_BYTES),
  };
}
