import { lz77, lz77Size, type GbaRom } from './bytes.js';
import type { BattleFace } from './battle.js';
import { ARMIES, COS } from './gba.js';
import { SOLDIER_FIRST, type GbaGame } from './gbadialogue.js';

/** The dialogue pictures of AW1 and AW2 (a CO's face by mood), found by content in any build. */

const PICTURE_SIZE = 0x480;
/**
 * Sizes of an AW2 portrait row: 0x44 in the US build; 0x54 in the European one, which adds four
 * words, LZ77 pictures that differ by language (not read).
 */
const AW2_ROW_SIZES = [0x44, 0x54];

function picture(rom: GbaRom, ptr: number): Uint8Array | null {
  if (!rom.isPtr(ptr) || lz77Size(rom, rom.off(ptr)) !== PICTURE_SIZE) return null;
  return lz77(rom, rom.off(ptr));
}

function palette(rom: GbaRom, at: number): Uint16Array {
  const p = new Uint16Array(16);
  for (let i = 0; i < 16; i++) p[i] = rom.u16(at + i * 2);
  return p;
}

/**
 * The dialogue pictures (48x48, 4-bit 8x8 tiles in rows of 6, by mood), keyed like the faces'
 * ids without the game ("nell", "soldier:blueMoon").
 * - AW2: 24 rows (US 0x084A0090, `sub_08043E3C`; EU 0x08523394): word 2 = the palettes, words 3-5 =
 *   the pictures by mood; `AW2_ROW_SIZES`.
 * - AW1: 5 pictures by CO (0x08285748, `sub_0801BE90`; missing moods are 0), palettes 32 bytes
 *   apart, their address in the literal pool just after the table's.
 */
export function readGbaPortraits(rom: GbaRom, game: GbaGame): Record<string, BattleFace> | undefined {
  const pic = (at: number) => picture(rom, rom.u32(at)) !== null;
  const out: Record<string, BattleFace> = {};
  if (game === 'aw2') {
    const rows = 24;
    for (const size of AW2_ROW_SIZES) {
      for (let at = 0; at + rows * size <= rom.size; at += 4) {
        let ok = true;
        for (let r = 0; r < rows && ok; r++) ok = pic(at + r * size + 12) && pic(at + r * size + 16) && pic(at + r * size + 20) && rom.isPtr(rom.u32(at + r * size + 8));
        if (!ok) continue;
        for (let r = 0; r < rows; r++) {
          const row = at + r * size;
          const key = r >= SOLDIER_FIRST ? `soldier:${ARMIES[r - SOLDIER_FIRST + 1]}` : COS[r];
          if (!key) continue;
          out[key] = { moods: [12, 16, 20].map((w) => picture(rom, rom.u32(row + w))!), palette: palette(rom, rom.off(rom.u32(row + 8))) };
        }
        return out;
      }
    }
    return undefined;
  }
  const cos = 11;
  for (let at = 0; at + cos * 20 <= rom.size; at += 4) {
    let ok = true;
    for (let c = 0; c < cos && ok; c++) ok = pic(at + c * 20) && pic(at + c * 20 + 4) && pic(at + c * 20 + 8);
    if (!ok) continue;
    const addr = rom.base + at;
    const lit = rom.find([addr & 255, (addr >> 8) & 255, (addr >> 16) & 255, addr >>> 24]);
    let pals: number | null = null;
    for (let l = lit; l >= 0 && l < lit + 0x20 && pals === null; l += 4) {
      const v = rom.u32(l);
      if (l > lit && rom.isPtr(v) && v !== addr) pals = rom.off(v);
    }
    if (lit < 0 || pals === null) return undefined;
    for (let c = 0; c < cos; c++) {
      const moods: Uint8Array[] = [];
      for (let m = 0; m < 5; m++) {
        const p = picture(rom, rom.u32(at + (c * 5 + m) * 4));
        if (p) moods.push(p);
        else break;
      }
      out[COS[c]!] = { moods, palette: palette(rom, pals + c * 32) };
    }
    return out;
  }
  return undefined;
}
