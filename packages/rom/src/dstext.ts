import type { GbaRom } from './bytes.js';

/**
 * Dual Strike's texts (`gTextBanks`, read by `Text_Get`): banks `{u32 firstId, u32 strings[lanes]}`
 * sorted by first id going down; a text id picks the first bank at or below it and indexes the
 * bank's string array with its low 24 bits. The North American build has one lane (8-byte banks,
 * strings in the same overlay); the European one has five, in the order of its language index,
 * each lane's arrays and strings in that language's own overlay.
 */
export interface TextBank {
  first: number;
  /** The string array of each language lane. */
  strings: number[];
}

/** The most lanes a bank is looked for with (the European build has five). */
const MAX_LANES = 8;

/** How many address words follow the id at `off` (the bank's lanes), 0 when it is not a bank. */
function lanesAt(ov: GbaRom, off: number, loaded: (addr: number) => boolean): number {
  if (ov.u32(off) & 0xffffff) return 0;
  let lanes = 0;
  while (lanes < MAX_LANES && loaded(ov.u32(off + 4 + lanes * 4))) lanes++;
  return lanes;
}

/**
 * The longest run of text banks in `ov` (at least eight). `loaded` says whether an address lies
 * in a module of the game: the string arrays need not be in `ov`.
 */
export function findTextBanks(ov: GbaRom, loaded: (addr: number) => boolean): TextBank[] {
  let best: TextBank[] = [];
  for (let off = 0; off + 8 <= ov.size; off += 4) {
    const lanes = lanesAt(ov, off, loaded);
    if (!lanes) continue;
    const stride = 4 + lanes * 4;
    const banks: TextBank[] = [];
    let prev = Infinity;
    for (let at = off; at + stride <= ov.size && lanesAt(ov, at, loaded) === lanes; at += stride) {
      const first = ov.u32(at);
      if (first >= prev) break;
      banks.push({ first, strings: Array.from({ length: lanes }, (_, i) => ov.u32(at + 4 + i * 4)) });
      prev = first;
    }
    if (banks.length > best.length) best = banks;
    if (banks.length > 1) off += banks.length * stride - 4;
  }
  return best.length >= 8 ? best : [];
}

/** `0x09 n`: an icon of the menus' font (n = 0x7E–0xC0); not a letter. */
const ICON = 0x09;
const LINE_BREAK = 0x0d;
const PAGE_BREAK = 0x0f;
/**
 * The letters and signs of bytes 0x80–0x9F: the European build writes Windows-1252 (French œ and
 * Œ, German „ and –), Latin-1 above; unassigned bytes are left out.
 */
const CP1252 = ['€', '', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '', 'Ž', '', '', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '', 'ž', 'Ÿ'];

/** A printable byte as its character; '' for the control bytes (0x0E, a printing pause, and the menus' layout codes). */
export const letter = (c: number) => (c < 0x20 || c === 0x7f ? '' : c < 0x80 || c >= 0xa0 ? String.fromCharCode(c) : CP1252[c - 0x80]!);

/** The texts of one language lane: names and dialogue by text id. */
export class DsTexts {
  constructor(
    private readonly banks: TextBank[],
    private readonly img: GbaRom | null,
    private readonly lane: number,
  ) {}

  /** The bytes of text `id` (`Text_Get`), decoded: line breaks as "\n", page breaks as "\f", icons left out. */
  private read(id: number, max: number): string | null {
    const img = this.img;
    const bank = this.banks.find((b) => b.first <= id);
    const arr = bank?.strings[this.lane];
    if (!img || arr === undefined || !img.isPtr(arr)) return null;
    const at = img.ptrAt(img.off(arr) + (id & 0xffffff) * 4);
    if (at === null) return null;
    let s = '';
    for (let i = at; i < at + max && i < img.size; i++) {
      const c = img.u8(i);
      if (c === 0) break;
      if (c === LINE_BREAK) s += '\n';
      else if (c === PAGE_BREAK) s += '\f';
      else if (c === ICON) i++;
      else s += letter(c);
    }
    return s;
  }

  /** A name, trimmed; '' when there is none. */
  name(id: number): string {
    return this.read(id, 64)?.trim() ?? '';
  }

  /** A dialogue text, without the spaces before a break or the breaks at its end. */
  dialogue(id: number): string | null {
    return this.read(id, 4096)?.replace(/ +(?=[\n\f])/g, '').replace(/[\f\n\s]+$/, '') || null;
  }
}
