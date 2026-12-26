import { longestRun, lz77Size, type GbaRom } from './bytes.js';
import { validArmies } from './gba.js';

/**
 * Dual Strike map header table (Ov000_gMapHeaders, ov000 0x022dbd28 in the US
 * ROM, 0xA0 bytes per entry, indexed by map id). Field names follow the
 * sturmds decompilation (include/game/map_header.h); details in
 * docs/research/README.md. Maps and unit lists are data of the same overlay
 * (US 0, EU 5: `dsmodules.ts`), the tile code -> terrain table is the file /bmap/003.
 */
export const STRIDE = 0xa0;
export const F = {
  script: 0x00,
  variants: 0x10,
  name: 0x14,
  tileset: 0x1a,
  weather: 0x1b,
  fog: 0x1c,
  players: 0x24,
  mapCase: 0x26,
  /** Speed par days, normal then hard (BattleScore_Speed). */
  par: 0x2c,
  dayLimit: 0x30,
  propertyGoal: 0x34,
  /** Countdown (state) and interval (startState) of the cannons (Map_DrawSpecialTerrain). */
  structureCountdown: 0x28,
  structureInterval: 0x2a,
  /** AI profile set (MapHeader.unk_41, AiProfile_BuildForPlayer). */
  aiProfileSet: 0x41,
  /** Bit 0: the computer leaves pipe seams alone (MapHeader.unk_42, func_0209dec0). */
  aiFlags: 0x42,
  maps: 0x44,
  units: 0x4c,
  cos: 0x54,
  /** The COs the CO screen offers, ids ended by 0 (MapHeader.coList); 0: every CO. */
  coList: 0x20,
  armies: 0x88,
  teams: 0x8d,
} as const;
const CASE_NONE = 0xffff;
/** Largest unpacked map the game allocates for (MapDataBuffer). */
export const MAX_MAP = 0xa14;

export function isEntry(ov: GbaRom, e: number): boolean {
  const map = ov.ptrAt(e + F.maps);
  if (map === null) return false;
  const size = lz77Size(ov, map);
  if (size < 6 || size > MAX_MAP || size % 2 !== 0) return false;
  const players = ov.u8(e + F.players);
  // Army bytes are indexed by map slot (1-based): slot 0's byte is unused.
  return players >= 2 && players <= 4 && ov.u16(e + F.mapCase) <= 9 && validArmies(ov, e + F.armies + 1, players);
}

/** Longest run of map headers in an overlay; returns the offset of map id 0. */
export function findTable(ov: GbaRom): { start: number; count: number } | null {
  const best = longestRun(ov, STRIDE, (off) => isEntry(ov, off));
  if (!best || best.count < 50) return null;
  // Map 0 has no map data (case 0xFFFF): the run starts at map 1.
  if (best.start >= STRIDE && ov.u16(best.start - STRIDE + F.mapCase) === CASE_NONE) {
    return { start: best.start - STRIDE, count: best.count + 1 };
  }
  return best;
}
