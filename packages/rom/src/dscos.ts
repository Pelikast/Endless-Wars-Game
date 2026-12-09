import { longestRun, type GbaRom } from './bytes.js';
import { dsModules } from './dsmodules.js';
import type { NdsRom } from './nds.js';

/**
 * Dual Strike's CO table (`gCoTable`, main ARM9; US 0x0215360C), found by content: one 0x220-byte
 * record per CO id (`DS_COS`, record 0 unused) whose name (+0x00) and six power quotes (+0x3C) are
 * text ids of the game's text banks and whose nation (+0x26) is 1 to 5. Read by the sound kit
 * (theme) and the power kit (names, quotes, effects).
 */
export const CO_SIZE = 0x220;
export const CO_COUNT = 27;
/** Theme: sequence id of the CO's music in the sound archive. */
export const CO_THEME = 0x14;
export const CO_NATION = 0x26;
export const CO_QUOTES = 0x3c;
export const NATION_BLACK_HOLE = 5;

/** A text id: the high byte of one of the banks' first ids, a small index below it. */
function isTextId(id: number, banks: Set<number>): boolean {
  return banks.has(id >>> 24) && (id & 0xffffff) < 0x10000;
}

function isRecord(a: GbaRom, rec: number, banks: Set<number>): boolean {
  const nation = a.u8(rec + CO_NATION);
  if (nation < 1 || nation > NATION_BLACK_HOLE || !a.u32(rec) || !isTextId(a.u32(rec), banks)) return false;
  for (let i = 0; i < 6; i++) if (!isTextId(a.u32(rec + CO_QUOTES + i * 4), banks)) return false;
  return true;
}

/** File offset of record 0 of `gCoTable` in the main ARM9 (the longest run of records; record 0 is one too), or null. */
export function findCoTable(nds: NdsRom): number | null {
  const a = nds.arm9();
  const banks = new Set((dsModules(nds)?.banks ?? []).map((b) => b.first >>> 24));
  const run = banks.size ? longestRun(a, CO_SIZE, (rec) => isRecord(a, rec, banks)) : null;
  return run && run.count > CO_COUNT ? run.start : null;
}

/** `gCoTable` in the North American build's main ARM9. */
const US_CO_TABLE = 0x0215360c;

/**
 * Whether the main ARM9 is laid out as the North American build's (its CO table at the US
 * address). The kits that still read fixed US addresses and `/bmap` numbers (capture, explosions,
 * shots, weather, day banner, labels, Von Bolt's bolt: docs/research/regions.md § 4.2) run only
 * then, so another build never gets a wrong picture from them, only none.
 */
export function hasUsLayout(nds: NdsRom): boolean {
  const table = findCoTable(nds);
  return table !== null && nds.arm9().base + table === US_CO_TABLE;
}
