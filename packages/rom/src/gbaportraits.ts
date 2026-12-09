import { lz77, lz77Size, u16s, u32le, type GbaRom } from './bytes.js';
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

const palette = (rom: GbaRom, at: number): Uint16Array => u16s(rom.bytes, at, 16);

/**
 * The dialogue pictures (48x48, 4-bit 8x8 tiles in rows of 6, by mood), keyed like the faces'
 * ids without the game ("nell", "soldier:blueMoon").
 * - AW2: 24 rows (US 0x084A0090, `sub_08043E3C`; EU 0x08523394): word 2 = the palettes, words 3-5 =
 *   the pictures by mood; `AW2_ROW_SIZES`.
 * - AW1: 5 pictures by CO (0x08285748, `sub_0801BE90`; missing moods are 0), palettes 32 bytes
 *   apart, their address in the literal pool just after the table's.
 */
export function readGbaPortraits(rom: GbaRom, game: GbaGame): Record<string, BattleFace> | undefined {
  return game === 'aw2' ? readAw2Portraits(rom) : readAw1Portraits(rom);
}

const AW2_ROWS = 24;

function readAw2Portraits(rom: GbaRom): Record<string, BattleFace> | undefined {
  for (const size of AW2_ROW_SIZES) {
    for (let at = 0; at + AW2_ROWS * size <= rom.size; at += 4) {
      const faces = aw2Rows(rom, at, size);
      if (faces) return faces;
    }
  }
  return undefined;
}

/** The AW2 portrait table at `at` with rows of `size` bytes, or null when a row lacks its palette or one of its three pictures. */
function aw2Rows(rom: GbaRom, at: number, size: number): Record<string, BattleFace> | null {
  const out: Record<string, BattleFace> = {};
  for (let r = 0; r < AW2_ROWS; r++) {
    const row = at + r * size;
    if (!rom.isPtr(rom.u32(row + 8))) return null;
    const moods: Uint8Array[] = [];
    for (const word of [12, 16, 20]) {
      const p = picture(rom, rom.u32(row + word));
      if (!p) return null;
      moods.push(p);
    }
    const key = r >= SOLDIER_FIRST ? `soldier:${ARMIES[r - SOLDIER_FIRST + 1]}` : COS[r];
    if (key) out[key] = { moods, palette: palette(rom, rom.off(rom.u32(row + 8))) };
  }
  return out;
}

const AW1_COS = 11;

function readAw1Portraits(rom: GbaRom): Record<string, BattleFace> | undefined {
  // The table: three pictures at least for each CO.
  const isPicture = (at: number) => picture(rom, rom.u32(at)) !== null;
  for (let at = 0; at + AW1_COS * 20 <= rom.size; at += 4) {
    let ok = true;
    for (let c = 0; c < AW1_COS && ok; c++) ok = isPicture(at + c * 20) && isPicture(at + c * 20 + 4) && isPicture(at + c * 20 + 8);
    if (!ok) continue;
    const pals = aw1Palettes(rom, at);
    if (pals === null) return undefined;
    const out: Record<string, BattleFace> = {};
    for (let c = 0; c < AW1_COS; c++) {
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

/** The palettes of the AW1 table at `at`: the next ROM pointer in the literal pool that loads the table, or null. */
function aw1Palettes(rom: GbaRom, table: number): number | null {
  const addr = rom.base + table;
  const lit = rom.find(u32le(addr));
  for (let l = lit + 4; lit >= 0 && l < lit + 0x20; l += 4) {
    const v = rom.u32(l);
    if (rom.isPtr(v) && v !== addr) return rom.off(v);
  }
  return null;
}
