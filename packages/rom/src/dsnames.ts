import { followCode, type CodePath } from './armsig.js';
import type { GbaRom } from './bytes.js';
import { dsModules } from './dsmodules.js';
import { lz77File, type NdsRom } from './nds.js';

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

/** The name a pointer of the main module's code leads to (`followCode`: a loader's literal, a table's entry), or null. */
export function codeName(nds: NdsRom, ...paths: CodePath[]): string | null {
  const a = nds.arm9();
  const ptr = followCode(a, ...paths);
  return ptr === null ? null : bmapName(a, ptr);
}

/** The `/bmap` file the code names (`codeName`), or null. */
export function codeFile(nds: NdsRom, ...paths: CodePath[]): Uint8Array | null {
  const name = codeName(nds, ...paths);
  return name === null ? null : bmapFile(nds, name);
}

/**
 * Entry `lane` of a per-language table of names (five pointers indexed by the language byte, the
 * strings beside them): in the data overlay in the North American build (all five the same), in
 * the main module in the European one. Null when `table` is in neither or the entry is no name.
 */
function laneName(nds: NdsRom, table: number | null, lane: number): string | null {
  const data = dsModules(nds)?.data;
  const img = [nds.arm9(), ...(data ? [data] : [])].find((i) => table !== null && i.isPtr(table + lane * 4));
  return img && table !== null ? bmapName(img, img.u32(img.off(table) + lane * 4)) : null;
}

/** The `/national` graphics (LZ77) that entry `lane` of a per-language table names (`laneName`), or null. */
export function nationalFile(nds: NdsRom, table: number | null, lane: number): Uint8Array | null {
  const name = laneName(nds, table, lane);
  return lz77File(name === null ? null : nds.file(`national/${name}`));
}
