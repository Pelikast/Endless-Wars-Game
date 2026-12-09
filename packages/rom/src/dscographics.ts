import type { BattleFace } from './battle.js';
import { u16s, u32le } from './bytes.js';
import { lz77File, type NdsRom } from './nds.js';

/**
 * Dual Strike's `gCoGraphics` (main module, 33 rows of 21 words by CO id): the `/syogun` files of
 * each CO's pictures by mood (words 4-6 the dialogue pictures, 10-12 the battle faces, of picture
 * variant 0) and, word 20, a pointer to the CO's 8 palettes.
 */

/** Bytes of a `gCoGraphics` row (21 words). */
const ROW_SIZE = 84;
/** Nell's battle face file, word 10 of her row. */
const NELL_FACE = [0x31, 0x34, 0x39, 0];

/** Offset in the main module of Nell's row (CO id 1): found by word 10 naming "149" and word 0 "000"; -1 when absent. */
export function coGraphicsRow(nds: NdsRom): number {
  const a = nds.arm9();
  const name = (p: number) => (a.isPtr(p) ? a.cString(a.off(p), 4) : '');
  for (let s = a.find(NELL_FACE); s >= 0; s = a.find(NELL_FACE, s + 1)) {
    const pointer = u32le(a.base + s);
    for (let at = a.find(pointer); at >= 0; at = a.find(pointer, at + 1)) {
      if (at % 4 === 0 && at >= 40 && name(a.u32(at - 40)) === '000') return at - 40;
    }
  }
  return -1;
}

/** Pictures by `gCoGraphics` row (`row`: Nell's) from Nell's (id 1) to `last`: `word` is the first mood's file. */
function coPictures(nds: NdsRom, row: number, last: number, word: number, size: number): (BattleFace | null)[] | undefined {
  if (row < 0) return undefined;
  const a = nds.arm9();
  const name = (p: number) => (a.isPtr(p) ? a.cString(a.off(p), 4) : '');
  const faces: (BattleFace | null)[] = [null];
  for (let co = 1; co <= last; co++) {
    const r = row + (co - 1) * ROW_SIZE;
    const moods: Uint8Array[] = [];
    for (let m = 0; m < 3; m++) {
      const raw = nds.file(`syogun/${name(a.u32(r + (word + m) * 4))}`);
      const t = raw && lz77File(raw);
      if (t && t.length >= size) moods.push(t.slice(0, size));
    }
    const pp = a.u32(r + 80);
    const palette = a.isPtr(pp) ? u16s(a.bytes, a.off(pp), 16) : new Uint16Array(16);
    faces.push(moods.length === 3 ? { moods, palette } : null);
  }
  return faces;
}

/** Battle faces (`Co_LoadMoodPicture`, words 10-12): 40x48 pixels, COs 1-27. */
export function readBattleFaces(nds: NdsRom, row: number): (BattleFace | null)[] | undefined {
  return coPictures(nds, row, 27, 10, 0x3c0);
}

/**
 * Dialogue pictures (`EventScript_LoadCoPicture`, `Co_LoadLargePicture`, words 4-6 by mood):
 * 48x48 pixels, 4-bit 8x8 tiles in rows of 6, by event picture number: COs 1-27, then the
 * soldiers of Orange Star, Blue Moon, Green Earth, Yellow Comet and Black Hole (28-32).
 */
export function readDialoguePortraits(nds: NdsRom, row: number): (BattleFace | null)[] | undefined {
  return coPictures(nds, row, 32, 4, 0x480);
}
