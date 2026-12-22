import { firepowerBonus, type MoveType, type Unit, type UnitTypeId } from '@awm/engine';
import { bestBaseDamage } from '../ds/score.js';
import { isEnemy, type Turn } from './context.js';

/**
 * The sector grid of turn start (gUnknown_0202DAD8, sub_0806279C then
 * sub_080627F4 via sub_08062C7C(0); modes.md § 8): the map cut in 4 × 4-tile
 * sectors (10 rows × 12 columns), each holding the strength of the enemy
 * units in it and around it, by movement class. Mode 6 heads for the
 * strongest. It reads every enemy unit without a visibility test: the
 * original sees through fog here, and the port does the same.
 */

const ROWS = 10;
const COLUMNS = 12;
/** Fields of a sector: foot +0x14, tires +0x18, treads +0x1C, air +0x20, sea +0x24. */
const FIELDS = 5;
const AIR = 3;
const SEA = 4;

const FIELD: Record<MoveType, number> = { foot: 0, boots: 0, tires: 1, treads: 2, pipe: 2, oozium: 2, air: AIR, sea: SEA, lander: SEA };

/**
 * sub_08043070: the better weapon's base damage of `attacker` against `target`,
 * with its army's firepower. The plain table, by the target's type: the lists
 * that plan with it (AW1 0x08060A5C and 0x080692E8, AW2 sub_080627F4 and
 * 0x08059C60) never look at whether a Sub is dived, unlike Dual Strike's.
 */
export function baseDamage(t: Turn, attacker: Unit, target: Unit): number {
  const base = bestBaseDamage(t.rules, attacker.type, { type: target.type, dived: false });
  return base <= 0 ? 0 : Math.trunc((base * (100 + firepowerBonus(t.s, t.rules, attacker))) / 100);
}

function add(grid: Int32Array, row: number, column: number, field: number, v: number): void {
  if (row < 0 || row >= ROWS || column < 0 || column >= COLUMNS) return;
  grid[(row * COLUMNS + column) * FIELDS + field]! += v;
}

/** The grid: `HP × base damage` of every own type against each enemy unit, a direct enemy whole in its sector and half around, an indirect a quarter in it and whole around. */
function buildSectors(t: Turn): Int32Array {
  const grid = new Int32Array(ROWS * COLUMNS * FIELDS);
  const types = Object.keys(t.rules.units) as UnitTypeId[];
  for (const e of t.s.units) {
    if (e.carriedBy !== null || !isEnemy(t, e.owner)) continue;
    const st = t.rules.units[e.type];
    if (!st) continue;
    const field = FIELD[st.moveType];
    const row = e.y >> 2;
    const column = e.x >> 2;
    for (const type of types) {
      const v = e.hp * baseDamage(t, { ...e, id: -1, type, owner: t.me, cargo: [], carriedBy: null }, e);
      if (v === 0) continue;
      const direct = st.minRange === 1;
      add(grid, row, column, field, direct ? v : v >> 2);
      const around = direct ? v >> 1 : v;
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) add(grid, row + dr, column + dc, field, around);
    }
  }
  return grid;
}

/** Mode 6's value of the sector holding (x, y): foot, tires and treads, plus air with an airport on the map and sea with a port. */
export function sectorValue(t: Turn, x: number, y: number): number {
  const grid = (t.sectors ??= buildSectors(t));
  const row = y >> 2;
  const column = x >> 2;
  if (row >= ROWS || column >= COLUMNS) return 0;
  const at = (row * COLUMNS + column) * FIELDS;
  let v = grid[at]! + grid[at + 1]! + grid[at + 2]!;
  if (t.mix & 1) v += grid[at + AIR]!;
  if (t.mix & 2) v += grid[at + SEA]!;
  return v;
}
