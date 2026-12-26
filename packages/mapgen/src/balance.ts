/** Small differences between the two halves, and the estimate that keeps them from tipping the map. */
import { isProperty, unitStats, type Ruleset, type TerrainId, type UnitTypeId } from '@awm/engine';
import { manhattan, type Board, type Spot } from './grid.js';
import type { Draw } from './random.js';

const CHANGES: Partial<Record<TerrainId, TerrainId[]>> = { plain: ['wood', 'wood', 'mountain'], wood: ['plain', 'mountain'], mountain: ['wood'] };

/** A few tiles of scenery, and sometimes one city, differ from one half to the other. */
export function roughen(board: Board, draw: Draw): void {
  const occupied = ([u, v]: Spot) => board.units.some((x) => x.u === u && x.v === v);
  const open = board.spots().filter((s) => CHANGES[board.terrain(...s)] && !occupied(s) && board.neighbours(...s).every((n) => board.terrain(...n) !== 'bridge'));
  for (const spot of draw.shuffle(open).slice(0, draw.between(2, 3 + Math.floor((board.length * board.width) / 60)))) {
    board.set(...spot, draw.pick(CHANGES[board.terrain(...spot)]!));
  }
  if (!draw.chance(30)) return;
  if (draw.chance(50)) {
    const cities = board.find('city', null);
    if (cities.length > 4) board.set(...draw.pick(cities), 'plain');
    return;
  }
  const room = open.filter((s) => board.terrain(...s) === 'plain' && board.neighbours(...s).every((n) => !isProperty(board.terrain(...n))));
  if (room.length) board.set(...draw.pick(room), 'city');
}

/** What each building is worth to the army that will hold it. */
const WORTH: Partial<Record<TerrainId, number>> = { city: 1, base: 2, airport: 1.5, port: 1, comTower: 1 };

/** The head start of moving first, on the same scale as the buildings' and units' shares. */
const FIRST_MOVE = 0.03;

/** Army 1's part of the buildings: its own, and the neutral ones as far as it gets there first. */
function propertyEdge(board: Board, rules: Ruleset, hqs: [Spot, Spot]): number {
  const walks = hqs.map((hq) => board.travel(rules, 'boots', hq));
  const held: [number, number] = [0, 0];
  for (const [u, v] of board.spots()) {
    const { terrain, owner } = board.get(u, v);
    const worth = WORTH[terrain] ?? 0;
    if (!worth) continue;
    if (owner !== null) {
      held[owner === 0 ? 0 : 1] += worth;
      continue;
    }
    const at = v * board.length + u;
    const [a, b] = walks.map((w) => (w[at]! < 0 ? manhattan([u, v], hqs[0]) * 2 : w[at]!)) as [number, number];
    const share = walks[0]![at]! < 0 && walks[1]![at]! < 0 ? 0.5 : Math.min(1, Math.max(0, 0.5 + (b - a) / 8));
    held[0] += worth * share;
    held[1] += worth * (1 - share);
  }
  return (held[0] - held[1]) / Math.max(1, held[0] + held[1]);
}

/** Army 1's estimated edge from the layout alone: buildings, standing units and the first move. */
export function advantage(board: Board, rules: Ruleset, hqs: [Spot, Spot]): number {
  const value: [number, number] = [0, 0];
  for (const u of board.units) value[u.owner === 0 ? 0 : 1] += unitStats(rules, u.type as UnitTypeId).cost;
  // A soldier counts for little against an empty board's economy, hence the floor.
  const units = (value[0] - value[1]) / (value[0] + value[1] + 20000);
  return propertyEdge(board, rules, hqs) + units + FIRST_MOVE;
}
