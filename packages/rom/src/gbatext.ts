import { longestRun, type GbaRom } from './bytes.js';
import type { RomLanguage } from './types.js';

/**
 * Text of AW1 and AW2 (one text engine): the ROM's string table, in one language or several, and
 * the dialogue box's decoding of its bytes.
 */

/**
 * The string table: `ids` texts in each of `languages` languages, interleaved by id. The game reads
 * text `id` in language `lang` at `table[id × languages + lang]` (AW2 EU Text_Get, 0x08004D80: the
 * language byte at 0x02028E40, five languages; AW1 EU the same with four). The North American
 * builds hold one language.
 */
export interface GbaTextTable {
  /** File offset of text 0 in the first language. */
  start: number;
  ids: number;
  languages: number;
}

/**
 * The fewest strings a table holds: AW2 US has 3,316, AW2 EU 16,640 (3,328 × 5), AW1 EU 9,888
 * (2,472 × 4), while the next longest run of ROM pointers in these ROMs holds 528.
 */
const MIN_STRINGS = 1000;

/**
 * The string table, found as the longest run of ROM pointers (every string of the game, one after
 * the other; nothing else in the ROMs comes close), read as `languages` interleaved languages. Null
 * when there is none or its length is not a whole number of ids.
 */
export function findTextTable(rom: GbaRom, languages: number): GbaTextTable | null {
  const run = longestRun(rom, 4, (off) => rom.ptrAt(off) !== null);
  if (!run || run.count < MIN_STRINGS || run.count % languages) return null;
  return { start: run.start, ids: run.count / languages, languages };
}

/** The language the texts are read in: the game's language index `index` among the ROM's `count`, and which it is. */
export interface GbaLanguage {
  count: number;
  index: number;
  code: RomLanguage;
}

/** The North American builds' one language. */
export const ENGLISH_ONLY: GbaLanguage = { count: 1, index: 0, code: 'en' };

/** The raw bytes of text `id` in language index `language` (Latin-1 code points, `GbaRom.cString`), or null. */
export function textAt(rom: GbaRom, table: GbaTextTable, id: number, language: number, max: number): string | null {
  if (id >= table.ids) return null;
  const p = rom.ptrAt(table.start + (id * table.languages + language) * 4);
  return p === null ? null : rom.cString(p, max);
}

/**
 * What stands for the name the player typed into the cartridge (escape 0x15), which Endless Wars
 * does not ask for: the rank the games' own advisers give the player, in the language read.
 */
const PLAYER_NAME: Record<RomLanguage, string> = { en: 'Commander', fr: 'Commandant', de: 'Kommandant', es: 'Comandante', it: 'Comandante' };

/**
 * Bytes 0x84-0x9F that the European font draws as the Windows-1252 letters, not as Latin-1's
 * control codes; the only ones in AW2 EU's texts (French: "…", "Œ", "œ"). 0x80-0x83 stay colour
 * codes in every build.
 */
const WINDOWS_1252: Readonly<Record<number, string>> = { 0x85: '…', 0x8c: 'Œ', 0x9c: 'œ' };

/** 0x09 and 0x0A followed by a byte from 0x80: an icon of the menus (its number), not a letter. */
const isIconEscape = (code: number, next: number) => (code === 0x09 || code === 0x0a) && next >= 0x80;

/**
 * Text as the dialogue box takes it: "\r" breaks a line ("\n"), 0x0F waits (a new page, "\f"),
 * 0x15 is the player's name; the colour codes (0x80-0x83), icons and other control codes are left
 * out. Letters are Latin-1 (the European builds' accents, ¡ ¿ « »), plus `WINDOWS_1252`.
 */
export function gbaText(raw: string, language: RomLanguage = 'en'): string {
  let s = '';
  for (let i = 0; i < raw.length; i++) {
    const x = raw.charCodeAt(i);
    if (x === 0x0d) s += '\n';
    else if (x === 0x0f) s += '\f';
    else if (x === 0x15) s += PLAYER_NAME[language];
    else if (isIconEscape(x, raw.charCodeAt(i + 1))) i++;
    else if ((x >= 0x20 && x < 0x7f) || x >= 0xa0) s += raw[i];
    else s += WINDOWS_1252[x] ?? '';
  }
  return s.replace(/[\f\n ]+$/, '').replace(/ +\n/g, '\n');
}
