import { lz77Stream, u16s } from './bytes.js';
import type { BattleHud, BattleQuotes } from './battle.js';
import type { NdsRom } from './nds.js';

/**
 * The battle screen's panels and quote pictures (`BattleHud_LoadGraphics`, `Battle_PickHappyQuote`).
 * The North American build keeps the panel tiles and their tail (blocks, palettes) in
 * `battle/res_battle` and the quote pictures in `battle/res_battle_lang_E`; the European build
 * moves the panel tiles to the head of each `battle/res_battle_lang_X` and leaves only the tail in
 * `battle/res_battle`. Both are read by their LZ77 streams, not by offsets.
 */

/** The panels: 304 4-bit tiles. */
const HUD_TILES = 304 * 32;
/** In the tail: the panels' blocks, then the five armies' palettes at +0x28C and the quotes' palette at +0x3A8 (US file 0x828, 0xAB4, 0xBD0). */
const HUD_BLOCKS = 0x3a8;
const HUD_PALETTES = 0x28c;
const QUOTE_PALETTE = 0x3a8;
/** A quote picture: 64x32 pixels; the file holds the four bubbles, then the eight lines. */
const QUOTE_BYTES = 0x400;
const BUBBLES = 4;
const LINES = 8;

/** The LZ77 streams of a file in order, each looked for at the 4-aligned offsets after the previous one. */
function streams(file: Uint8Array): { at: number; end: number; data: Uint8Array }[] {
  const out: { at: number; end: number; data: Uint8Array }[] = [];
  for (let at = 0; at + 4 <= file.length; at += 4) {
    if (file[at] !== 0x10) continue;
    const size = file[at + 1]! | (file[at + 2]! << 8) | (file[at + 3]! << 16);
    const s = size ? lz77Stream(file, at + 4, size) : null;
    if (!s) continue;
    out.push({ at, ...s });
    at = ((s.end + 3) & ~3) - 4;
  }
  return out;
}

/** The panel tiles and the tail that goes with them, in either build's layout. */
function hudParts(nds: NdsRom, suffix: string): { tiles: Uint8Array; tail: Uint8Array } | null {
  const res = nds.file('battle/res_battle');
  if (!res) return null;
  const own = res[0] === 0x10 ? streams(res)[0] : undefined;
  if (own?.at === 0) return { tiles: own.data, tail: res.subarray((own.end + 3) & ~3) };
  const lang = nds.file(`battle/res_battle_lang_${suffix}`);
  const head = lang && streams(lang)[0];
  return head && head.at === 0 ? { tiles: head.data, tail: res } : null;
}

export function readHud(nds: NdsRom, suffix: string): BattleHud | undefined {
  const parts = hudParts(nds, suffix);
  if (!parts || parts.tiles.length < HUD_TILES || parts.tail.length < HUD_BLOCKS) return undefined;
  const { tiles, tail } = parts;
  const palettes = [0, 1, 2, 3, 4].map((a) => u16s(tail, HUD_PALETTES + a * 32, 16));
  return { tiles: tiles.slice(0, HUD_TILES), blocks: tail.slice(0, HUD_BLOCKS), palettes };
}

export function readQuotes(nds: NdsRom, suffix: string): BattleQuotes | undefined {
  const parts = hudParts(nds, suffix);
  const lang = nds.file(`battle/res_battle_lang_${suffix}`);
  if (!parts || !lang || parts.tail.length < QUOTE_PALETTE + 32) return undefined;
  const pictures = streams(lang).filter((s) => s.data.length === QUOTE_BYTES).map((s) => s.data);
  if (pictures.length < BUBBLES + LINES) return undefined;
  return { palette: u16s(parts.tail, QUOTE_PALETTE, 16), bubbles: pictures.slice(0, BUBBLES), lines: pictures.slice(BUBBLES, BUBBLES + LINES) };
}
