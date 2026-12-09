import type { GameId } from '@awm/engine';
import { rgb555 } from './art.js';
import { lz77Stream, u16s } from './bytes.js';
import type { NdsRom } from './nds.js';

/**
 * What the title screen and the menus borrow from the main ROM, kept on the
 * device like the other kits (nothing is committed nor sent). Dual Strike:
 * the default menu wallpaper. AW1 and AW2 have none found yet: the client
 * composes a scene with the map graphics (`ArtKit`) instead.
 */
export interface UiKit {
  game: GameId;
  /** `UI_VERSION` of the reader. */
  version: number;
  backdrop?: Backdrop;
}

/** A background picture: one palette index per pixel, and its palette (BGR555; index 0 is drawn too). */
export interface Backdrop {
  width: number;
  height: number;
  pixels: Uint8Array;
  palette: Uint16Array;
}

export const UI_VERSION = 1;

/**
 * Parts of an `/ohashi/res_*` file of Dual Strike: LZ77 streams one after the
 * other (each padded to 4 bytes), then raw bytes to the end (sturmds,
 * tools/gfx.py). Null when the file does not have that shape.
 */
export function resParts(data: Uint8Array): Uint8Array[] | null {
  const parts: Uint8Array[] = [];
  let p = 0;
  while (p + 4 <= data.length && data[p] === 0x10) {
    const size = data[p + 1]! | (data[p + 2]! << 8) | (data[p + 3]! << 16);
    const part = lz77Stream(data, p + 4, size);
    if (!part) return null;
    parts.push(part.data);
    p = (part.end + 3) & ~3;
  }
  parts.push(data.slice(p));
  return parts;
}

/**
 * Lays out a background layer: 8x8 tiles (4 or 8 bits per pixel), map entries
 * of 16 bits (tile in bits 0-9, flips in 10 and 11, palette bank in 12-15)
 * in screen blocks of 32x32 entries, `width` x `height` pixels.
 */
export function layoutLayer(tiles: Uint8Array, map: Uint8Array, bpp: 4 | 8, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  const blocksW = Math.max(1, width / 256);
  const tileBytes = bpp * 8;
  for (let ty = 0; ty < height / 8; ty++)
    for (let tx = 0; tx < width / 8; tx++) {
      const block = Math.floor(ty / 32) * blocksW + Math.floor(tx / 32);
      const i = block * 1024 + (ty % 32) * 32 + (tx % 32);
      const e = map[i * 2]! | (map[i * 2 + 1]! << 8);
      const t = (e & 0x3ff) * tileBytes;
      const bank = bpp === 4 ? (e >> 12) * 16 : 0;
      for (let y = 0; y < 8; y++)
        for (let x = 0; x < 8; x++) {
          const sx = e & 0x400 ? 7 - x : x;
          const sy = e & 0x800 ? 7 - y : y;
          const v = bpp === 8 ? tiles[t + sy * 8 + sx]! : (tiles[t + sy * 4 + (sx >> 1)]! >> ((sx & 1) * 4)) & 15;
          out[(ty * 8 + y) * width + tx * 8 + x] = bpp === 8 ? v : v && bank + v;
        }
    }
  return out;
}

/** The default wallpaper's file (`/ohashi`), the first name of the wallpaper list. */
const DEFAULT_WALL = 'res_wall_default';

/**
 * The default wallpaper's name in language `lane`. `Wallpaper_LoadSelected` reads a list of
 * names: one per wallpaper in the North American build, a row of five per wallpaper in the
 * European one (lane order, English the bare name: `res_wall_default_F`…). The list is the word
 * of the main module pointing at the bare name; entry `lane` of its row is taken when it names
 * the same picture with a suffix.
 */
function wallpaperName(nds: NdsRom, lane: number): string {
  const a = nds.arm9();
  const pattern = [...DEFAULT_WALL, '\0'].map((c) => c.charCodeAt(0));
  for (let at = a.find(pattern); at >= 0; at = a.find(pattern, at + 1)) {
    if (at > 0 && a.u8(at - 1) !== 0) continue;
    const addr = a.base + at;
    for (let o = 0; o + 4 <= a.size; o += 4) {
      if (a.u32(o) !== addr) continue;
      const ptr = a.u32(o + lane * 4);
      const name = a.isPtr(ptr) ? a.cString(a.off(ptr), 32) : '';
      return name.startsWith(`${DEFAULT_WALL}_`) ? name : DEFAULT_WALL;
    }
  }
  return DEFAULT_WALL;
}

/**
 * Dual Strike's default menu wallpaper in language `lane` (`/ohashi/res_wall_default`; the
 * European build's others carry the language's words): 8-bit tiles, a 64x32 map and 256 colours.
 * The picture fills its top left 320x192 pixels (the screen shows 256 of them as the layer scrolls).
 */
function readDsBackdrop(nds: NdsRom, lane: number): Backdrop | null {
  const file = nds.file(`ohashi/${wallpaperName(nds, lane)}`);
  const parts = file && resParts(file);
  if (!parts || parts.length !== 3 || parts[1]!.length !== 4096 || parts[2]!.length < 512) return null;
  const full = layoutLayer(parts[0]!, parts[1]!, 8, 512, 256);
  const width = 320;
  const height = 192;
  const pixels = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) pixels.set(full.subarray(y * 512, y * 512 + width), y * width);
  return { width, height, pixels, palette: u16s(parts[2]!, 0, 256) };
}

export function readDsUi(nds: NdsRom, lane = 0): UiKit {
  const backdrop = readDsBackdrop(nds, lane);
  return { game: 'awds', version: UI_VERSION, ...(backdrop ? { backdrop } : {}) };
}

export function readGbaUi(game: 'aw1' | 'aw2'): UiKit {
  return { game, version: UI_VERSION };
}

/** RGBA pixels of a backdrop. */
export function backdropRgba(b: Backdrop): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(b.width * b.height * 4);
  const colours = Array.from(b.palette, (c) => rgb555(c));
  for (let i = 0; i < b.pixels.length; i++) {
    const [r, g, bl] = colours[b.pixels[i]!]!;
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = bl;
    out[i * 4 + 3] = 255;
  }
  return out;
}
