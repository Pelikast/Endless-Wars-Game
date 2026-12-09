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

/** The texts of one language lane: names and dialogue by text id. */
export class DsTexts {
  constructor(
    private readonly banks: TextBank[],
    private readonly img: GbaRom | null,
    private readonly lane: number,
  ) {}

  /** Offset of text `id`'s bytes in the lane's image (`Text_Get`), or null. */
  private at(id: number): number | null {
    const bank = this.banks.find((b) => b.first <= id);
    const arr = bank?.strings[this.lane];
    if (!this.img || arr === undefined || !this.img.isPtr(arr)) return null;
    return this.img.ptrAt(this.img.off(arr) + (id & 0xffffff) * 4);
  }

  /** A name: the text as Latin-1, trimmed; '' when there is none. */
  name(id: number): string {
    const at = this.at(id);
    return at === null || !this.img ? '' : this.img.cString(at).trim();
  }

  /** A dialogue text: its line breaks (0x0D) as "\n", page breaks (0x0F) as "\f", other controls and icons left out. */
  dialogue(id: number): string | null {
    const at = this.at(id);
    const img = this.img;
    if (at === null || !img) return null;
    let s = '';
    for (let i = at; i < at + 4096 && i < img.size; i++) {
      const c = img.u8(i);
      if (c === 0) break;
      if (c === 0x0d) s += '\n';
      else if (c === 0x0f) s += '\f';
      else if (c === ICON) i++;
      else if (c >= 0x20) s += String.fromCharCode(c);
    }
    return s.replace(/ +(?=[\n\f])/g, '').replace(/[\f\n\s]+$/, '') || null;
  }
}
