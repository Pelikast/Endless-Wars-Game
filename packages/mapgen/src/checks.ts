/**
 * What makes a map coherent, checked on the finished map whatever drew it: the two armies can
 * meet, every building can be reached, the water, bridges and rivers are shaped as the games' are,
 * and the map passes the checks of a published one.
 */
import { isProperty, mapIssues, moveCost, parseMapFile, unitStats, type MapDef, type MoveType, type Ruleset, type TerrainId } from '@awm/engine';
import { checkPublish, rulesFor } from '@awm/online';
import { Board, type Spot } from './grid.js';
import { largestSea } from './sites.js';
import { inOpenWater, isWater } from './water.js';

const MAKES_UNITS = new Set<TerrainId>(['base', 'airport', 'port']);
/** Ranges seen in the games' own two-army maps, widened a little. */
const PROPERTY_SHARE: [number, number] = [0.04, 0.17];
const MAX_MOUNTAINS = 0.2;
const MAX_WATER = 0.55;
const MIN_SEA = 10;

function boardOf(map: MapDef): Board {
  const board = new Board(map.width, map.height, 'mirror');
  map.tiles.forEach((t, i) => board.set(i % map.width, Math.floor(i / map.width), t.terrain, t.owner ?? null));
  board.units = map.units.map((u) => ({ type: u.type, owner: u.owner, u: u.x, v: u.y }));
  return board;
}

const at = (board: Board, cost: Int32Array, [u, v]: Spot): number => cost[v * board.length + u]!;

/** One cheapest way from the walk's start to `goal`, the ends left out. */
function wayTo(board: Board, rules: Ruleset, moveType: MoveType, cost: Int32Array, goal: Spot): Spot[] {
  const way: Spot[] = [];
  let spot = goal;
  while (at(board, cost, spot) > 0) {
    const step = moveCost(rules, 'default', 'clear', moveType, board.terrain(...spot));
    const before = board.neighbours(...spot).find((n) => at(board, cost, n) === at(board, cost, spot) - step);
    if (!before) break;
    spot = before;
    if (at(board, cost, spot) > 0) way.push(spot);
  }
  return way;
}

/** Whether one tile alone closes every road between the headquarters to vehicles. */
function hasChoke(board: Board, rules: Ruleset, from: Spot, to: Spot): boolean {
  const cost = board.travel(rules, 'treads', from);
  return wayTo(board, rules, 'treads', cost, to).some((wall) => at(board, board.travel(rules, 'treads', from, wall), to) < 0);
}

/** The armies meet on land, by more than one way unless both can fly over. */
function meeting(board: Board, rules: Ruleset, hqs: [Spot, Spot]): string[] {
  const flying = [0, 1].every((o) => board.find('airport', o).length > 0);
  const walk = board.travel(rules, 'boots', hqs[0]);
  const drive = board.travel(rules, 'treads', hqs[0]);
  if (at(board, walk, hqs[1]) < 0 || at(board, drive, hqs[1]) < 0) return ['reach.hq'];
  return !flying && hasChoke(board, rules, ...hqs) ? ['choke'] : [];
}

/** Every building can be taken (an island's by air), and every factory's units can leave it. */
function buildings(board: Board, rules: Ruleset, hqs: [Spot, Spot]): string[] {
  const out = new Set<string>();
  const flying = [0, 1].every((o) => board.find('airport', o).length > 0);
  const walks = hqs.map((hq) => board.travel(rules, 'boots', hq));
  const drives = hqs.map((hq) => board.travel(rules, 'treads', hq));
  let count = 0;
  for (const spot of board.spots()) {
    const terrain = board.terrain(...spot);
    if (!isProperty(terrain)) continue;
    count++;
    if (!flying && walks.every((w) => at(board, w, spot) < 0)) out.add('reach.property');
    if (terrain === 'base' && drives.every((d) => at(board, d, spot) < 0)) out.add('base.exit');
  }
  const share = count / (board.length * board.width);
  if (share < PROPERTY_SHARE[0] || share > PROPERTY_SHARE[1]) out.add('properties');
  for (const owner of [0, 1]) {
    const produces = board.spots().some((s) => board.get(...s).owner === owner && MAKES_UNITS.has(board.terrain(...s)));
    if (!produces && !board.units.some((u) => u.owner === owner)) out.add('production');
  }
  return [...out];
}

/** Ports open on one great sea, so the fleets can meet. */
function harbours(board: Board): string[] {
  const ports = board.spots().filter((s) => board.terrain(...s) === 'port');
  if (!ports.length) return [];
  const sea = largestSea(board);
  const opens = (s: Spot) => board.neighbours(...s).some(([u, v]) => sea.has(v * board.length + u));
  return sea.size >= MIN_SEA && ports.every(opens) ? [] : ['port.sea'];
}

/** Land or a bridge, off the board included. */
const dryAt = (board: Board, u: number, v: number): boolean => !board.inside(u, v) || (!isWater(board.terrain(u, v)) && board.terrain(u, v) !== 'river');

function bridgeFits(board: Board, u: number, v: number): boolean {
  const way = (du: number, dv: number) => dryAt(board, u + du, v + dv) && dryAt(board, u - du, v - dv);
  const flow = (du: number, dv: number) => !dryAt(board, u + du, v + dv) && !dryAt(board, u - du, v - dv);
  return (way(1, 0) && flow(0, 1)) || (way(0, 1) && flow(1, 0));
}

/** The shapes of water, beaches, rivers and bridges. */
function shapes(board: Board): string[] {
  const out = new Set<string>();
  const river = (u: number, v: number) => board.inside(u, v) && board.terrain(u, v) === 'river';
  for (const spot of board.spots()) {
    const [u, v] = spot;
    const terrain = board.terrain(u, v);
    if (terrain === 'sea' && !inOpenWater(board, u, v)) out.add('water.thin');
    if (terrain === 'bridge' && !bridgeFits(board, u, v)) out.add('bridge');
    if (river(u, v) && river(u + 1, v) && river(u, v + 1) && river(u + 1, v + 1)) out.add('river.block');
    if (terrain === 'shoal' && !(board.touches(u, v, isWater) && board.touches(u, v, (t) => !isWater(t)))) out.add('shoal');
    if (!isWater(terrain) && !isProperty(terrain) && board.neighbours(u, v).every(([a, b]) => isWater(board.terrain(a, b)))) out.add('land.lone');
  }
  const share = (test: (t: TerrainId) => boolean) => board.spots().filter((s) => test(board.terrain(...s))).length / (board.length * board.width);
  if (share((t) => t === 'mountain') > MAX_MOUNTAINS) out.add('mountains');
  if (share(isWater) > MAX_WATER) out.add('water.share');
  return [...out];
}

/** Units stand apart, on terrain they can be on, never on the enemy's buildings. */
function units(board: Board, rules: Ruleset): string[] {
  const seen = new Set<number>();
  for (const unit of board.units) {
    const { u, v, owner } = unit;
    const cell = board.get(u, v);
    const move = unitStats(rules, unit.type).moveType;
    if (seen.has(v * board.length + u) || moveCost(rules, 'default', 'clear', move, cell.terrain) < 0 || (cell.owner !== null && cell.owner !== owner)) return ['units'];
    seen.add(v * board.length + u);
  }
  return [];
}

/** The checks of a published map, and no remark at all from the editor's. */
function publishable(map: MapDef, rules: Ruleset): string[] {
  const published = checkPublish(map);
  if (!published.ok) return [`publish.${published.reason}`];
  const issues = mapIssues(parseMapFile(JSON.stringify(map)), rules);
  return issues.map((i) => `issue.${i.code}`);
}

/** Every problem found, by name; none: the map can be offered. */
export function layoutProblems(map: MapDef): string[] {
  const { rules } = rulesFor(map, map.rules.base);
  const board = boardOf(map);
  const [first, second] = [0, 1].map((o) => board.find('hq', o));
  if (first?.length !== 1 || second?.length !== 1 || board.find('hq', null).length) return ['hq'];
  const hqs: [Spot, Spot] = [first[0]!, second[0]!];
  return [...meeting(board, rules, hqs), ...buildings(board, rules, hqs), ...harbours(board), ...shapes(board), ...units(board, rules), ...publishable(map, rules)];
}
