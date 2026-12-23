import { GBA_AI_MODE_COUNT, type MapTile, type MapUnitPlacement, type TerrainId, type UnitTypeId } from '@awm/engine';
import type { GbaRom } from './bytes.js';
import type { MissionStructure, StructureKind } from './types.js';

/**
 * Pieces shared by Advance Wars 1 and 2: both store a map as one 16-bit tile
 * id per cell and turn it into a terrain byte (low 5 bits: terrain code, top
 * 3 bits: owner slot) through a 512-byte ROM table. See docs/research/README.md.
 */

/** Army ids of the map tables (slot bytes), 1-based. */
export const ARMIES = [null, 'orangeStar', 'blueMoon', 'greenEarth', 'yellowComet', 'blackHole'] as const;

/** Unit type ids of the GBA games (Dual Strike numbering, 1-based). */
export const UNITS: (UnitTypeId | null)[] = [
  null, 'infantry', 'mech', 'mdTank', 'megatank', 'tank', 'recon', 'apc', 'neotank', 'piperunner',
  'artillery', 'rockets', 'stealth', 'blackBomb', 'antiAir', 'missiles', 'fighter', 'bomber',
  'blackBoat', 'bCopter', 'tCopter', 'battleship', 'cruiser', 'lander', 'sub', 'carrier', 'oozium',
];

/** CO ids of the GBA games, in the games' order. */
export const COS = [
  'nell', 'andy', 'max', 'olaf', 'sami', 'grit', 'kanbei', 'sonja', 'eagle', 'drake', 'sturm',
  'flak', 'lash', 'adder', 'hawke', 'hachi', 'colin', 'jess', 'sensei',
] as const;

/** CO given to a slot whose CO the original lets the player pick. */
export const DEFAULT_CO: Record<string, string> = {
  orangeStar: 'andy',
  blueMoon: 'olaf',
  greenEarth: 'eagle',
  yellowComet: 'kanbei',
  blackHole: 'sturm',
};

/** Terrain codes (low 5 bits of the terrain byte). Code 9 is the body of a structure. */
const TERRAIN_CODES: (TerrainId | null)[] = [
  null, 'plain', 'river', 'mountain', 'wood', 'road', 'city', 'sea', 'hq', 'structure', 'airport',
  'port', 'bridge', 'shoal', 'base', 'pipe', 'pipeSeam', 'silo', 'siloUsed', 'reef', 'lab',
];

/** Terrain code drawn for an engine terrain (a broken seam shows as plain, Dual Strike's com tower as a city). */
export const TERRAIN_CODE_OF: Partial<Record<TerrainId, number>> = {
  ...Object.fromEntries(TERRAIN_CODES.flatMap((t, i) => (t ? [[t, i]] : []))),
  brokenSeam: 1,
  comTower: 6,
};

/** Structure codes 21..31: kind and facing. */
const STRUCTURE_CODES: Record<number, [StructureKind | null, number?]> = {
  21: ['minicannon', 0],
  22: ['minicannon', 1],
  23: ['minicannon', 2],
  24: ['minicannon', 3],
  25: ['laser'],
  26: ['blackCannon', 0],
  27: ['blackCannon', 1],
  28: ['volcano'],
  29: ['factory'],
  30: ['deathray'],
  /** Kind 8 (sub_0803E108): 4x4 scenery with no HP, like Dual Strike's missile platforms. */
  31: [null],
};

/** The neutral, then slot 1..4 properties row of the tile table (tile ids 0x1C0..0x1D8). */
const PROPERTY_ROW = [
  0x08, 0x0e, 0x06, 0x0a, 0x0b, 0x28, 0x2e, 0x26, 0x2a, 0x2b, 0x48, 0x4e, 0x46, 0x4a, 0x4b, 0x68, 0x6e, 0x66,
  0x6a, 0x6b, 0x88, 0x8e, 0x86, 0x8a, 0x8b,
];

/**
 * Finds the tile id -> terrain byte table by its property row, so a hack that
 * moves it still works. AW2 has a short copy without structures: prefer the
 * one that knows the missile silo tile (0x180).
 */
export function findTileTable(rom: GbaRom): Uint8Array | null {
  let best: number | null = null;
  for (const at of rom.findAll(PROPERTY_ROW)) {
    const t = at - 0x1c0;
    if (t < 0 || rom.u8(t) !== 0 || rom.u8(t + 1) !== 1 || rom.u8(t + 0x20) !== 3) continue;
    if (best === null || (rom.u8(best + 0x180) === 0 && rom.u8(t + 0x180) !== 0)) best = t;
  }
  return best === null ? null : rom.bytes.slice(best, best + 0x200);
}

export interface DecodedTerrain {
  tiles: MapTile[];
  structures: MissionStructure[];
}

/** True when the `players` bytes from `off` are army ids (1..5): a check of the map table entries. */
export function validArmies(rom: GbaRom, off: number, players: number): boolean {
  for (let i = 0; i < players; i++) {
    const a = rom.u8(off + i);
    if (a < 1 || a > 5) return false;
  }
  return true;
}

/** The `cells` little-endian u16 tile ids of an unpacked map, after its `header` bytes (the size). */
export function mapTileIds(raw: Uint8Array, header: number, cells: number): Uint16Array {
  const ids = new Uint16Array(cells);
  for (let k = 0; k < cells; k++) ids[k] = raw[header + k * 2]! | (raw[header + 1 + k * 2]! << 8);
  return ids;
}

/** An unpacked AW2 or Dual Strike map: a width and a height byte, then the tile ids; null when the data is short of them. */
export function readSizedMap(raw: Uint8Array | null): { w: number; h: number; ids: Uint16Array } | null {
  if (!raw || raw.length < 2) return null;
  const w = raw[0]!;
  const h = raw[1]!;
  if (w === 0 || h === 0 || raw.length < 2 + w * h * 2) return null;
  return { w, h, ids: mapTileIds(raw, 2, w * h) };
}

/** Turns tile ids into engine tiles. Owners are map slots (1..4) mapped to player indexes. */
export function decodeTiles(ids: ArrayLike<number>, w: number, table: Uint8Array, players: number): DecodedTerrain {
  const tiles: MapTile[] = [];
  const structures: MissionStructure[] = [];
  for (let i = 0; i < ids.length; i++) {
    const byte = table[ids[i]! & 0x1ff] ?? 0;
    const code = byte & 0x1f;
    const slot = byte >> 5;
    const special = STRUCTURE_CODES[code];
    if (special) {
      if (special[0]) structures.push({ kind: special[0], x: i % w, y: Math.floor(i / w), ...(special[1] !== undefined ? { dir: special[1] } : {}) });
      tiles.push({ terrain: 'structure' });
      continue;
    }
    const terrain = TERRAIN_CODES[code] ?? 'plain';
    if (['city', 'base', 'airport', 'port', 'hq', 'lab'].includes(terrain)) {
      tiles.push({ terrain, owner: slot >= 1 && slot <= players ? slot - 1 : null });
    } else tiles.push({ terrain });
  }
  return { tiles, structures };
}

/**
 * AW2's AI mode of a placed unit (byte 9 of its record, the unit's +0x0b,
 * sub_080196F4) as a Dual Strike order. sub_0805B3F4 and sub_0805BF3C run
 * the mode's routine from the tables at 0x08576890 and 0x085768B8: modes 1
 * and 7 march on an enemy HQ (sub_0805AD90, sub_0805B4D8 finds an HQ the
 * army's team does not own), Dual Strike's order 2. Modes 2-6 aim at areas
 * weighed by enemy foot soldiers, enemy properties or own units (sub_0805BE10,
 * sub_0805BE54, sub_0805BEA0), which no Dual Strike order matches: those
 * units draw an order like bought ones, as do mode 0 (the type's default)
 * and every AW1 unit (the byte is always 0 there).
 */
const AI_MODE_ORDERS: Partial<Record<number, number>> = { 1: 2, 7: 2 };

/**
 * A placed unit's GBA AI mode (MapUnitPlacement.aiMode). Both games copy a byte
 * of the line to the unit's +0x0B: AW2 byte 9 (sub_080196F4), AW1 byte 10
 * (0x08018958, the loader of its unit lists; byte 9 is 0 there). A romhack's
 * byte past the mode tables is left out, so that the computer rolls one.
 */
const placedMode = (game: 'aw1' | 'aw2', line: (offset: number) => number): number | undefined => {
  const mode = line(game === 'aw1' ? 10 : 9);
  return mode < GBA_AI_MODE_COUNT ? mode : undefined;
};

/** A unit list's line: the unit it places, and byte 3, the flags AW1 copies to the unit (0x08018958; zero in AW2's lists). */
export interface GbaUnitLine {
  unit: MapUnitPlacement;
  flags: number;
}

/** The units of a list (`readUnitLines`), for the games whose flags say nothing. */
export function readUnits(rom: GbaRom, game: 'aw1' | 'aw2', off: number, players: number, w: number, h: number): MapUnitPlacement[] {
  return readUnitLines(rom, game, off, players, w, h).map((l) => l.unit);
}

/**
 * Reads a unit list: 12-byte records, `FE slot` starts an army section,
 * `FF` ends the list; otherwise x, y, unit type, flags, HP (0-100), ammo, fuel, -, -, AI mode.
 */
export function readUnitLines(rom: GbaRom, game: 'aw1' | 'aw2', off: number, players: number, w: number, h: number): GbaUnitLine[] {
  const lines: GbaUnitLine[] = [];
  let slot = 0;
  for (let i = 0; i < 400; i++, off += 12) {
    const tag = rom.u8(off);
    if (tag === 0xff) break;
    if (tag === 0xfe) {
      slot = rom.u8(off + 1);
      continue;
    }
    const x = tag;
    const y = rom.u8(off + 1);
    const type = UNITS[rom.u8(off + 2)];
    const hp = rom.u8(off + 4);
    if (!type || slot < 1 || slot > players || x >= w || y >= h) continue;
    const order = AI_MODE_ORDERS[rom.u8(off + 9)];
    const mode = placedMode(game, (at) => rom.u8(off + at));
    const unit: MapUnitPlacement = {
      type,
      owner: slot - 1,
      x,
      y,
      ...(hp > 0 && hp < 100 ? { hp } : {}),
      ...(order !== undefined ? { aiOrder: order } : {}),
      ...(mode !== undefined ? { aiMode: mode } : {}),
    };
    lines.push({ unit, flags: rom.u8(off + 3) });
  }
  return lines;
}

/** True when `off` looks like a unit list (used to validate pointers). */
export function isUnitList(rom: GbaRom, off: number): boolean {
  if (rom.u8(off) !== 0xfe) return false;
  for (let i = 0; i < 400; i++, off += 12) {
    const tag = rom.u8(off);
    if (tag === 0xff) return true;
    if (tag === 0xfe) {
      if (rom.u8(off + 1) < 1 || rom.u8(off + 1) > 4) return false;
    } else if (tag >= 64 || rom.u8(off + 1) >= 64 || !UNITS[rom.u8(off + 2)]) return false;
  }
  return false;
}
