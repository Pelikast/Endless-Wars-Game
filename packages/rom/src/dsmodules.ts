import type { GbaRom } from './bytes.js';
import { findTable, STRIDE } from './dsheader.js';
import type { NdsRom } from './nds.js';
import { DsTexts, findTextBanks, type TextBank } from './dstext.js';

/**
 * The ARM9 overlays of Dual Strike that the readers need, found by what they hold rather than by
 * number: the North American build keeps map headers, texts and unit stats in overlay 0 and the
 * map scripts in overlay 1; the European build moves the data to overlay 5, the scripts to
 * overlay 6, and gives each language its own text overlay (0 to 4, all loaded at one address).
 */
export interface DsModules {
  /** Map headers, maps, unit lists, text banks, unit stats (US overlay 0, EU 5). */
  data: GbaRom;
  /** The map header table in `data` (offset of map id 0). */
  table: { start: number; count: number };
  /** Where the map headers' script pointers lead (US overlay 1, EU 6). */
  scripts: GbaRom | null;
  /** `gTextBanks`: by first id going down, each with one string array per language lane. */
  banks: TextBank[];
  /** The image holding each lane's string arrays (US: the data overlay; EU: one overlay per language). */
  texts: (GbaRom | null)[];
}

/** Seven trigger list pointers at a map header's script pointer (`MapScript`, `dsscript.ts`). */
const TRIGGER_LISTS = 7;
const TRIGGER_RECORD = 8;
const TRIGGER_END = 26;

/** Every overlay of the cartridge, decompressed once. */
function overlays(nds: NdsRom): GbaRom[] {
  const all: GbaRom[] = [];
  for (let id = 0; id < 64; id++) {
    const ov = nds.overlay(id);
    if (ov) all.push(ov);
  }
  return all;
}

/** A trigger list: records of kind at most 26 ending with kind 26 inside the image. */
function isTriggerList(img: GbaRom, at: number): boolean {
  if (!img.isPtr(at)) return false;
  for (let o = img.off(at), n = 0; n < 256 && o + TRIGGER_RECORD <= img.size; n++, o += TRIGGER_RECORD) {
    const kind = img.u8(o);
    if (kind === TRIGGER_END) return true;
    if (kind > TRIGGER_END) return false;
  }
  return false;
}

/** How many of the map headers' script pointers lead to seven well-formed trigger lists in `img`. */
function scriptScore(img: GbaRom, scripts: number[]): number {
  let score = 0;
  for (const s of scripts) {
    if (!img.isPtr(s)) continue;
    let lists = 0;
    while (lists < TRIGGER_LISTS && isTriggerList(img, img.u32(img.off(s) + lists * 4))) lists++;
    if (lists === TRIGGER_LISTS) score++;
  }
  return score;
}

/**
 * How many of a lane's string arrays read in `img`: the first entries of each array point inside
 * it at the start of a string (the byte before is a terminator). Five overlays share one load
 * address in the European build, so only the language's own overlay reads as text.
 */
function textScore(img: GbaRom, banks: TextBank[], lane: number): number {
  let score = 0;
  for (const bank of banks) {
    const arr = bank.strings[lane] ?? 0;
    if (!img.isPtr(arr)) continue;
    for (let i = 0; i < 4; i++) {
      const p = img.u32(img.off(arr) + i * 4);
      if (img.isPtr(p) && (p === img.base || img.u8(img.off(p) - 1) === 0)) score++;
    }
  }
  return score;
}

function best<T>(xs: T[], score: (x: T) => number): T | null {
  let top: T | null = null;
  let topScore = 0;
  for (const x of xs) {
    const s = score(x);
    if (s > topScore) [top, topScore] = [x, s];
  }
  return top;
}

function findModules(nds: NdsRom): DsModules | null {
  const all = overlays(nds);
  const tables = new Map(all.map((ov) => [ov, findTable(ov)]));
  const data = best(all, (ov) => tables.get(ov)?.count ?? 0);
  const table = data && tables.get(data);
  if (!data || !table) return null;
  const arm9 = nds.arm9();
  const loaded = (addr: number) => arm9.isPtr(addr) || all.some((ov) => ov.isPtr(addr));
  const scriptPtrs: number[] = [];
  for (let id = 0; id < table.count; id++) {
    const s = data.u32(table.start + id * STRIDE);
    if (s) scriptPtrs.push(s);
  }
  const banks = findTextBanks(data, loaded);
  const lanes = banks[0]?.strings.length ?? 0;
  const texts: (GbaRom | null)[] = [];
  for (let lane = 0; lane < lanes; lane++) {
    const img = best(all, (ov) => textScore(ov, banks, lane));
    texts.push(img && textScore(img, banks, lane) * 2 >= banks.length ? img : null);
  }
  return { data, table, scripts: best(all, (ov) => scriptScore(ov, scriptPtrs)), banks, texts };
}

const found = new WeakMap<NdsRom, DsModules | null>();

/** The overlays of `nds` by content, found once per cartridge (every DS reader asks for them). */
export function dsModules(nds: NdsRom): DsModules | null {
  if (!found.has(nds)) found.set(nds, findModules(nds));
  return found.get(nds) ?? null;
}

/** The game's texts in language `lane` (none when the cartridge's modules are not found). */
export function dsTexts(nds: NdsRom, lane: number): DsTexts {
  const m = dsModules(nds);
  return new DsTexts(m?.banks ?? [], m?.texts[lane] ?? null, lane);
}

/** A pointer to a language suffix string: "_" and one capital letter (`File_LocalizePath`). */
function suffixAt(a: GbaRom, ptr: number): string | null {
  if (!a.isPtr(ptr)) return null;
  const o = a.off(ptr);
  const c = a.u8(o + 1);
  return a.u8(o) === 0x5f && c >= 0x41 && c <= 0x5a && a.u8(o + 2) === 0 ? String.fromCharCode(c) : null;
}

/**
 * The file name suffix of each language lane, from the table `File_LocalizePath` indexes by the
 * language (main ARM9; US 0x0216D940, EU 0x0218B5C8): the longest run of pointers to "_E", "_F",
 * "_D", "_S", "_I" (both builds hold all five; German is D).
 */
function findSuffixes(nds: NdsRom): string[] {
  const a = nds.arm9();
  let best: string[] = [];
  for (let off = 0; off + 4 <= a.size; off += 4) {
    const run: string[] = [];
    for (let s = suffixAt(a, a.u32(off)); s !== null; s = suffixAt(a, a.u32(off + run.length * 4))) run.push(s);
    if (run.length > best.length) best = run;
  }
  return best;
}

const suffixes = new WeakMap<NdsRom, string[]>();

/** The suffix of the files of language `lane` ("E" when the table is not found). */
export function dsSuffix(nds: NdsRom, lane: number): string {
  if (!suffixes.has(nds)) suffixes.set(nds, findSuffixes(nds));
  return suffixes.get(nds)?.[lane] ?? 'E';
}
