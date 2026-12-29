import { fixesBug, tileIndex, unitById, unitStats, type Unit, type UnitTypeId } from '@awm/engine';
import { phantom } from '../ds/kinds.js';
import { fillMoves, isShore } from '../ds/range.js';
import { isEnemy, isListed, searchClass, serviceOf, teamOwned, type GbaGame, type Turn } from './context.js';
import { SEARCH_RADIUS } from './move.js';
import { modeOf } from './profile.js';

/**
 * Where a loaded Lander lands its cargo (docs/research/gba-ai/transport.md
 * § 2): the cargo's mode picks a routine (sub_0805B3F4, table
 * gUnknown_08576890; AW1 0x080624D4, 0x083B7C74) that walks the army's
 * property groups (sub_0806209C; AW1 0x08068A5C), floods from a property
 * with the cargo's costs and, when the land there suits the cargo, marks the
 * shoals and ports of that flood as the zone (map + 0x3C72). The same tests
 * judge where a second cargo may land (sub_0805BF3C, gUnknown_085768B8).
 */

/** sub_0805B4A8: the zone lists' movement class (unit +0x1A: 2 tires → 1, 4 treads → 2, else 0) and the type each class floods with (sub_0806209C). */
const CLASS_TYPE: readonly UnitTypeId[] = ['infantry', 'recon', 'tank'];
function zoneClass(t: Turn, type: UnitTypeId): number {
  const move = unitStats(t.rules, type).moveType;
  return move === 'tires' ? 1 : move === 'treads' ? 2 : 0;
}

/** The original's lists hold 31 groups (`cmp #0x1E`); 123 records per class (`cmp #0x7A`) is never reached on a GBA map. */
const MAX_GROUPS = 31;

/**
 * sub_08062330 + sub_080623C4: the listed properties, nearest first by plain
 * distance to where the army's turn starts (army bytes +0x2D/+0x2E, the
 * map's cursor start) [inferred: its HQ; the map's first tile without one],
 * the first in row-major order on ties.
 */
function seedOrder(t: Turn): number[] {
  const { s } = t;
  const hq = Math.max(0, s.tiles.findIndex((tile) => tile.terrain === 'hq' && tile.owner === t.me));
  const dist = (idx: number) => Math.abs((idx % s.width) - (hq % s.width)) + Math.abs(Math.floor(idx / s.width) - Math.floor(hq / s.width));
  const list: number[] = [];
  s.tiles.forEach((tile, idx) => {
    if (isListed(tile.terrain)) list.push(idx);
  });
  return list.sort((x, y) => dist(x) - dist(y));
}

/**
 * sub_080620FC(class, type): from the nearest property not yet grouped, a
 * flood with the class's type (radius 120, not stopped by units); the
 * properties it reaches, in row-major order, are the group. The original
 * closes the last group with 0xFF instead of 0xFE, so a search that runs past
 * it reads beyond the lists; the port ends the lists there.
 */
function groupsOf(t: Turn, cls: number): number[][] {
  const cached = t.zones[cls];
  if (cached) return cached;
  const grouped = new Uint8Array(t.s.width * t.s.height);
  const groups: number[][] = [];
  for (const seed of seedOrder(t)) {
    if (grouped[seed]) continue;
    if (groups.length === MAX_GROUPS) break;
    const group: number[] = [];
    fillMoves(t, phantom(t.s.width, CLASS_TYPE[cls]!, seed, t.me), seed, SEARCH_RADIUS, false).forEach((c, idx) => {
      if (c < 0 || grouped[idx] || !isListed(t.s.tiles[idx]!.terrain)) return;
      grouped[idx] = 1;
      group.push(idx);
    });
    groups.push(group);
  }
  t.zones[cls] = groups;
  return groups;
}

/** What stands and what is owned in a flood (the counters sub_08058318, sub_0805848C, sub_080583DC, sub_080585D4, sub_080586CC). */
interface Census {
  /** The team's land units with a main weapon that the property tests count (sub_08058318; AW1 0x0805F2E0). */
  armed: number;
  /** The same for the enemy test (sub_08058254; AW1 0x0805F21C). */
  armedForEnemies: number;
  /** The team's Infantry and Mechs (sub_0805848C). */
  soldiers: number;
  /** Enemy land units (sub_080583DC). */
  enemies: number;
  /** Listed properties the team does not own, an HQ counting 30 (sub_080585D4). */
  value: number;
  /** The army's land units in the supply state (sub_080586CC). */
  supplying: number;
}

/**
 * The tile a counter reads a unit on. The counters of both games walk the army slots, cargo included, and read the
 * stored x, y without a carried test (AW1 0x0805F21C-0x0805F6D4, AW2 0x08058254-0x08058732), so a unit on board counts
 * on its boarding tile (the phantom, visibleEnemies). With this bug fixed (`phantomCargo`) it counts where it rides, on its transport's.
 */
function standing(t: Turn, u: Unit): number {
  if (!fixesBug(t.s, 'phantomCargo')) return tileIndex(t.s, u.x, u.y);
  let v = u;
  for (let hop = 0; v.carriedBy !== null && hop < 4; hop++) v = unitById(t.s, v.carriedBy) ?? v;
  return tileIndex(t.s, v.x, v.y);
}

/**
 * Which land units with a main weapon the two counters keep, a difference
 * between the games: AW2's are the same code (type > 2, soldiers excepted);
 * AW1's 0x0805F2E0 skips only empty slots (0x0805F33A), so it counts Mechs, and
 * 0x0805F21C skips types above 2 (`bhi` 0x0805F278): soldiers only, of which
 * only the Mech has a main weapon. That test is the inverse of its twin's, a bug
 * (owner, 23/12/2026): with the original's bugs fixed it counts as AW2's.
 */
const ARMED_COUNTERS: Record<GbaGame, { properties: (soldier: boolean) => boolean; enemies: (soldier: boolean) => boolean }> = {
  aw1: { properties: () => true, enemies: (soldier) => soldier },
  aw2: { properties: (soldier) => !soldier, enemies: (soldier) => !soldier },
};

function census(t: Turn, plane: Int16Array): Census {
  const c: Census = { armed: 0, armedForEnemies: 0, soldiers: 0, enemies: 0, value: 0, supplying: 0 };
  const counts = ARMED_COUNTERS[t.game];
  const forEnemies = fixesBug(t.s, 'landerCount') ? ARMED_COUNTERS.aw2.enemies : counts.enemies;
  for (const u of t.s.units) {
    if (plane[standing(t, u)]! < 0) continue;
    const st = unitStats(t.rules, u.type);
    const land = searchClass(st) === 'land';
    const soldier = u.type === 'infantry' || u.type === 'mech';
    if (isEnemy(t, u.owner)) {
      if (land) c.enemies++;
      continue;
    }
    if (soldier) c.soldiers++;
    if (land && st.ammo > 0) {
      if (counts.properties(soldier)) c.armed++;
      if (forEnemies(soldier)) c.armedForEnemies++;
    }
    if (u.owner === t.me && land && serviceOf(u) === 'supply') c.supplying++;
  }
  plane.forEach((d, idx) => {
    if (d >= 0 && isListed(t.s.tiles[idx]!.terrain) && !teamOwned(t, idx)) c.value += t.s.tiles[idx]!.terrain === 'hq' ? 30 : 1;
  });
  return c;
}

/** A test of one routine on the flood from a property, and whether it floods with Infantry costs (mode 2) rather than the cargo's. */
interface Check {
  infantry: boolean;
  test: (c: Census) => boolean;
}

const SOLDIERS: Check = { infantry: true, test: (c) => c.armed < c.soldiers };
const PROPERTIES: Check = { infantry: false, test: (c) => c.armed < c.value + 5 };
const ENEMIES: Check = { infantry: false, test: (c) => c.enemies !== 0 && c.armedForEnemies < c.enemies + 5 };

/** The groups a routine tries: each group's first property the team does not own (sub_0805B5BC), or each group's first property (sub_0805B6A0). */
type Seeds = 'unowned' | 'first';

interface Routine extends Check {
  seeds: Seeds;
  /** sub_0805AE88 and sub_0805B2EC run mode 3's routine when no group suits. */
  thenProperties: boolean;
}

/** Modes 3 and 5 (sub_0805AF90), also what modes 2 and 9 fall back to. */
const BY_PROPERTIES: Routine = { ...PROPERTIES, seeds: 'unowned', thenProperties: false };

/** Modes 1 and 7: the side of the enemy HQ (sub_0805AD90). */
const HQ = 'hq';

/** gUnknown_08576890 by cargo mode: 0 none, 1 / 7 HQ, 2 sub_0805AE88, 3 / 5 sub_0805AF90, 4 / 6 sub_0805B0AC, 8 sub_0805B1CC, 9 sub_0805B2EC. */
const ROUTINES: readonly (Routine | typeof HQ | null)[] = [
  null,
  HQ,
  { ...SOLDIERS, seeds: 'unowned', thenProperties: true },
  BY_PROPERTIES,
  { ...ENEMIES, seeds: 'first', thenProperties: false },
  BY_PROPERTIES,
  { ...ENEMIES, seeds: 'first', thenProperties: false },
  HQ,
  { infantry: false, test: (c) => c.value !== 0 && c.soldiers < c.value + 2, seeds: 'unowned', thenProperties: false },
  { infantry: false, test: (c) => c.supplying !== 0, seeds: 'first', thenProperties: true },
];

/** gUnknown_085768B8 by the second cargo's mode: the same tests on a flood from the side it would land on (sub_0805BDE4 … sub_0805BEF0); 0 and 9 never. */
const SIDE_CHECKS: readonly (Check | typeof HQ | null)[] = [
  null, HQ, SOLDIERS, PROPERTIES, ENEMIES, PROPERTIES, ENEMIES, HQ, { infantry: false, test: (c) => c.soldiers < c.value + 2 }, null,
];

/** sub_0805B3F4's default when the cargo's mode is 0: Infantry, Mech and APC 8, type 9 9, others 0. */
function cargoMode(t: Turn, cargo: Unit): number {
  const mode = modeOf(t, cargo);
  if (mode !== 0) return mode;
  if (cargo.type === 'infantry' || cargo.type === 'mech' || cargo.type === 'apc') return 8;
  return cargo.type === 'piperunner' ? 9 : 0;
}

/** FindEnemyHqInPropertySet 0x080625AC reads so many entries of a class's list, where each group's end marker takes one too. */
const AW1_HQ_ENTRIES = 32;

/** sub_0805B4D8: the first enemy HQ (an HQ the team does not own) in the class's groups; AW1 only looks at the first entries, unless the game has this bug fixed (`hqLimit`). */
function enemyHq(t: Turn, cls: number): number {
  let left = t.game === 'aw1' && !fixesBug(t.s, 'hqLimit') ? AW1_HQ_ENTRIES : Infinity;
  for (const group of groupsOf(t, cls)) {
    for (const idx of group.slice(0, Math.max(0, left))) if (t.s.tiles[idx]!.terrain === 'hq' && !teamOwned(t, idx)) return idx;
    left -= group.length + 1;
  }
  return -1;
}

function seedsOf(t: Turn, cls: number, seeds: Seeds): number[] {
  const out: number[] = [];
  for (const group of groupsOf(t, cls)) {
    const seed = seeds === 'first' ? group[0] : group.find((idx) => !teamOwned(t, idx));
    if (seed !== undefined) out.push(seed);
  }
  return out;
}

/** The zone flood: from `from`, with the type's costs, radius profile +0x0F, not stopped by units. */
const zoneFlood = (t: Turn, type: UnitTypeId, from: number) => fillMoves(t, phantom(t.s.width, type, from, t.me), from, t.profile.landerRadius, false);

/** The marks of sub_0805AD90's sweep: the shoals and ports the flood reaches. */
function shoresOf(t: Turn, plane: Int16Array): Uint8Array {
  const zone = new Uint8Array(plane.length);
  plane.forEach((d, idx) => {
    if (d >= 0 && isShore(t, idx)) zone[idx]!++;
  });
  return zone;
}

function runRoutine(t: Turn, cargo: Unit, r: Routine): Uint8Array | null {
  const cls = zoneClass(t, cargo.type);
  for (const seed of seedsOf(t, cls, r.seeds)) {
    const plane = zoneFlood(t, r.infantry ? 'infantry' : cargo.type, seed);
    if (r.test(census(t, plane))) return shoresOf(t, plane);
  }
  return null;
}

/** The end step instead of a zone. */
export const END = 'end';

/**
 * sub_0805B3F4: the zone of the Lander's first cargo, null when its routine
 * finds none (no action), END when the routine ends the evaluation (no enemy
 * HQ for modes 1 and 7; modes 2 and 9 when mode 3's routine finds nothing
 * either, where the original loops forever on its last group).
 */
export function cargoZone(t: Turn, cargo: Unit): Uint8Array | typeof END | null {
  const r = ROUTINES[cargoMode(t, cargo)];
  if (!r) return null;
  if (r === HQ) {
    const hq = enemyHq(t, zoneClass(t, cargo.type));
    return hq < 0 ? END : shoresOf(t, zoneFlood(t, cargo.type, hq));
  }
  const zone = runRoutine(t, cargo, r);
  if (zone || !r.thenProperties) return zone;
  return runRoutine(t, cargo, BY_PROPERTIES) ?? END;
}

/** sub_0805BF3C: may the second cargo land on `side`? */
export function sideSuits(t: Turn, cargo: Unit, side: number): boolean {
  const check = SIDE_CHECKS[cargoMode(t, cargo)];
  if (!check) return false;
  if (check === HQ) return enemyHq(t, zoneClass(t, cargo.type)) >= 0;
  return check.test(census(t, zoneFlood(t, check.infantry ? 'infantry' : cargo.type, side)));
}
