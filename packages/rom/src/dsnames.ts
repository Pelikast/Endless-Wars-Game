import type { GbaRom } from './bytes.js';
import type { NdsRom } from './nds.js';

/**
 * Dual Strike names its `/bmap` files by three hex digits, and the code reaches them through
 * pointers to those names (`"04e"`). The European build renumbers the files from `027` on, so a
 * name is only ever taken from the game's own pointers, never written in a reader.
 */

const isHexDigit = (c: number) => (c >= 0x30 && c <= 0x39) || (c >= 0x61 && c <= 0x66);

/** The `/bmap` name a pointer of `img` leads to ("04e"), or null when it is not one. */
export function bmapName(img: GbaRom, ptr: number): string | null {
  if (!img.isPtr(ptr)) return null;
  const o = img.off(ptr);
  return isHexDigit(img.u8(o)) && isHexDigit(img.u8(o + 1)) && isHexDigit(img.u8(o + 2)) && img.u8(o + 3) === 0 ? img.cString(o, 3) : null;
}

/**
 * The first table of `img` with `rows` rows of `cols` name pointers (`cols * 4` bytes apart) that
 * `accept` takes (given the row's names), as a file offset; null when there is none.
 */
export function findNameTable(img: GbaRom, rows: number, cols: number, accept: (names: string[][]) => boolean): number | null {
  const stride = cols * 4;
  for (let off = 0; off + rows * stride <= img.size; off += 4) {
    if (bmapName(img, img.u32(off)) === null) continue;
    const names: string[][] = [];
    for (let r = 0; r < rows; r++) {
      const row: string[] = [];
      for (let c = 0; c < cols; c++) {
        const n = bmapName(img, img.u32(off + r * stride + c * 4));
        if (n === null) break;
        row.push(n);
      }
      if (row.length < cols) break;
      names.push(row);
    }
    if (names.length === rows && accept(names)) return off;
  }
  return null;
}

/** A `/bmap` file by name. */
export const bmapFile = (nds: NdsRom, name: string) => nds.file(`bmap/${name}`);
