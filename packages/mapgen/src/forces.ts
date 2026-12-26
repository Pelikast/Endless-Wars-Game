/** The units standing on the map before the first turn. */
import { isProperty, moveCost, unitStats, type Ruleset, type UnitTypeId } from '@awm/engine';
import { manhattan, type Board, type Spot } from './grid.js';
import type { Draw } from './random.js';
import type { Plan } from './types.js';

/** How often each unit is drawn for a standing army, the cheap ones first. */
const WEIGHTS: Partial<Record<UnitTypeId, number>> = {
  infantry: 22, mech: 9, recon: 9, tank: 20, apc: 4, artillery: 10, antiAir: 8, mdTank: 7, rockets: 5, missiles: 3, neotank: 2, megatank: 1, bCopter: 6, tCopter: 2,
};

/** The units of this game a standing army can hold. */
function pool(rules: Ruleset): Record<string, number> {
  return Object.fromEntries(Object.entries(WEIGHTS).filter(([type]) => rules.units[type as UnitTypeId]));
}

function occupied(board: Board, [u, v]: Spot): boolean {
  return board.units.some((x) => x.u === u && x.v === v);
}

/** Whether a unit of `type` can stand on the tile at the start: passable, empty and not a building. */
function fits(board: Board, rules: Ruleset, type: UnitTypeId, spot: Spot): boolean {
  const terrain = board.terrain(...spot);
  const move = unitStats(rules, type).moveType;
  return !isProperty(terrain) && !occupied(board, spot) && moveCost(rules, 'default', 'clear', move, terrain) > 0;
}

/** A tile for `type` of `owner`, among those `wanted` tiles out from its headquarters (nearer the front when farther). */
function station(board: Board, draw: Draw, rules: Ruleset, type: UnitTypeId, owner: number, wanted: number): boolean {
  const hq = board.find('hq', owner)[0];
  if (!hq) return false;
  const ownSide = ([u]: Spot) => (owner === 0 ? board.homeHalf(u) : board.homeHalf(board.length - 1 - u));
  const open = board.spots().filter((s) => ownSide(s) && fits(board, rules, type, s));
  if (!open.length) return false;
  const band = open.filter((s) => Math.abs(manhattan(s, hq) - wanted) <= 2);
  const [u, v] = draw.pick(band.length ? band : open);
  board.units.push({ type, owner, u, v });
  return true;
}

/** A unit and its reflection for the other army. */
function pair(board: Board, draw: Draw, rules: Ruleset, type: UnitTypeId, wanted: number): number {
  if (!station(board, draw, rules, type, 0, wanted)) return 0;
  const { u, v } = board.units[board.units.length - 1]!;
  const [pu, pv] = board.partner(u, v);
  if ((pu === u && pv === v) || !fits(board, rules, type, [pu, pv])) {
    board.units.pop();
    return 0;
  }
  board.units.push({ type, owner: 1, u: pu, v: pv });
  return unitStats(rules, type).cost;
}

/** The pre-deployed battle's two armies, or now and then a small vanguard on the other maps. */
export function deploy(board: Board, draw: Draw, plan: Plan, rules: Ruleset): void {
  const reach = Math.floor(board.length / 3);
  if (plan.family !== 'battle') {
    if (draw.chance(30)) {
      for (let n = draw.between(1, 3); n > 0; n--) pair(board, draw, rules, draw.pick<UnitTypeId>(['infantry', 'infantry', 'recon', 'tank', 'mech']), draw.between(1, reach));
    }
    return;
  }
  let budget = plan.size === 'medium' ? draw.between(40, 65) * 1000 : draw.between(25, 40) * 1000;
  for (let i = 0; i < 2; i++) budget -= pair(board, draw, rules, 'infantry', draw.between(1, reach));
  const weights = pool(rules);
  for (let tries = 0; budget > 0 && tries < 40; tries++) {
    const type = draw.weighted(weights) as UnitTypeId;
    const stats = unitStats(rules, type);
    if (stats.cost > budget + 4000) continue;
    // Indirect fire waits behind, the rest stands forward.
    budget -= pair(board, draw, rules, type, stats.minRange > 1 ? draw.between(1, reach) : draw.between(reach, reach + 3));
  }
}

/** The second mover's usual compensation in the games' own maps: a foot soldier already out. */
export function compensate(board: Board, draw: Draw, rules: Ruleset): boolean {
  const base = board.find('base', 1)[0] ?? board.find('hq', 1)[0];
  if (!base) return false;
  return station(board, draw, rules, 'infantry', 1, manhattan(base, board.find('hq', 1)[0] ?? base) + 2);
}

/** The units each step of handicap adds: a mech, a tank, then both (with a war chest, `toMapDef`). */
const REINFORCEMENTS: readonly UnitTypeId[][] = [[], ['mech'], ['tank'], ['tank', 'mech']];

/** What one army gets when the trials find the other too strong, standing near its headquarters. */
export function reinforce(board: Board, draw: Draw, rules: Ruleset, handicap: number): boolean {
  const owner = handicap > 0 ? 0 : 1;
  return (REINFORCEMENTS[Math.abs(handicap)] ?? []).every((type) => station(board, draw, rules, type, owner, draw.between(2, 4)));
}
