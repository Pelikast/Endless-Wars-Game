import { FACINGS, type MapDef, type MapStructure, type StructureType } from '@awm/engine';
import type { GbaRom } from './bytes.js';
import type { MissionStructure, StructureKind } from './types.js';

/**
 * The campaigns' special structures (Black Cannons, the Death Ray, the Grand Bolt...) as the
 * engine places them, from what the AW2 and Dual Strike readers find in a map.
 */

const ENGINE_TYPE: Record<StructureKind, StructureType> = {
  minicannon: 'minicannon',
  laser: 'laser',
  blackCannon: 'blackCannon',
  volcano: 'volcano',
  factory: 'factory',
  deathray: 'deathray',
  blackCrystal: 'blackCrystal',
  blackObelisk: 'blackObelisk',
  grandBolt: 'gboltWeakPoint',
};

/** Offset of the core tile (the one the map stores the code on) from the top-left (AW2 sub_0803DF98, DS MapObject_GetKindOffset). */
const CORE_OFFSET: Partial<Record<StructureKind, [number, number]>> = {
  blackCannon: [1, 1],
  deathray: [1, 1],
  blackObelisk: [1, 1],
  volcano: [1, 2],
  factory: [1, 2],
};

/** Structures the engine runs as the games do. The factory deploys units and the Grand Bolt fires by script. */
export const HANDLED_STRUCTURES: ReadonlySet<StructureKind> = new Set([
  'minicannon',
  'laser',
  'blackCannon',
  'volcano',
  'deathray',
  'blackCrystal',
  'blackObelisk',
]);

export interface StructureSetup {
  /** Countdown / interval the map entry gives the cannons and the laser. */
  countdown: number;
  interval: number;
  /** AW2: interval the map loader gives up-facing Black Cannons instead. */
  upInterval?: number;
  /** Volcano target tiles by its variant (DS) or by day (AW2). */
  volcano: (v: number | undefined) => [number, number][][] | null;
}

/**
 * Engine structures for a mission: top-left tile, facing, the first Black
 * Hole army as owner (the games run them on Black Hole's turns).
 */
export function toMapStructures(found: MissionStructure[], players: MapDef['players'], setup: StructureSetup): MapStructure[] {
  const bh = players.findIndex((p) => p.army === 'blackHole');
  return found.map((f) => {
    const [dx, dy] = CORE_OFFSET[f.kind] ?? [0, 0];
    const type = ENGINE_TYPE[f.kind];
    const st: MapStructure = { type, x: f.x - dx, y: f.y - dy };
    if ((type === 'minicannon' || type === 'blackCannon') && f.dir !== undefined) st.facing = FACINGS[f.dir] ?? 'down';
    if (bh >= 0 && type !== 'volcano') st.owner = bh;
    if (type === 'minicannon' || type === 'blackCannon' || type === 'laser') {
      st.countdown = setup.countdown;
      st.interval = type === 'blackCannon' && st.facing === 'up' && setup.upInterval ? setup.upInterval : setup.interval;
    }
    if (type === 'volcano') {
      const targets = setup.volcano(f.dir);
      if (targets) st.targets = targets;
    }
    return st;
  });
}

/** Volcano tile lists sit in the ROM as `{u16 x, u16 y}` runs ended by x = 0xFFFF: the one at `off`, or null. */
function tileList(rom: GbaRom, off: number): [number, number][] | null {
  const out: [number, number][] = [];
  for (let i = 0; i < 64; i++, off += 4) {
    if (off + 4 > rom.size) return null;
    const x = rom.u16(off);
    if (x === 0xffff) return out;
    const y = rom.u16(off + 2);
    if (x >= 64 || y >= 64) return null;
    out.push([x, y]);
  }
  return null;
}

/**
 * Pointer tables to volcano tile lists, found by content: `count` pointers
 * whose non-empty lists follow each other (AW2 gUnknown_0849F728, DS
 * data_02167e98). `firstEmpty`: the first list holds no tile (DS variant 0).
 */
export function findTileLists(rom: GbaRom, count: number, firstEmpty: boolean): [number, number][][] | null {
  const base = rom.base;
  for (let off = 0; off + count * 4 <= rom.size; off += 4) {
    const p0 = rom.u32(off) - base;
    if (p0 < 0 || p0 >= rom.size || p0 & 3) continue;
    const lists: [number, number][][] = [];
    let next = p0;
    for (let i = 0; i < count; i++) {
      const p = rom.u32(off + i * 4) - base;
      if (i > 0 && lists[i - 1]!.length && p !== next) break;
      if (p < 0 || p >= rom.size) break;
      const l = tileList(rom, p);
      if (!l || (i === 0 && firstEmpty !== (l.length === 0)) || (i > 0 && l.length < 4)) break;
      lists.push(l);
      next = p + (l.length + 1) * 4;
    }
    if (lists.length === count) return lists;
  }
  return null;
}
