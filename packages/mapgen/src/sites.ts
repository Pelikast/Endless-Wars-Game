/** Where the buildings stand: each army's headquarters, its factories and cities, the neutral prizes. */
import { isProperty, type Ruleset, type TerrainId } from '@awm/engine';
import { manhattan, type Board, type Spot } from './grid.js';
import type { Draw } from './random.js';
import type { Plan } from './types.js';
import { inOpenWater, isWater } from './water.js';

interface Site {
  board: Board;
  draw: Draw;
  /** Foot movement points from army 1's headquarters. */
  walk: Int32Array;
}

const BUILDABLE = new Set<TerrainId>(['plain', 'wood']);

/** A tile a new building can take: open ground of army 1's half, no other building beside it. */
function free({ board }: Site, [u, v]: Spot): boolean {
  return board.homeHalf(u) && BUILDABLE.has(board.terrain(u, v)) && board.neighbours(u, v).every(([a, b]) => !isProperty(board.terrain(a, b)));
}

/** Tiles on foot between `min` and `max` points from army 1's headquarters. */
const near = (site: Site, [u, v]: Spot, min: number, max: number): boolean => {
  const d = site.walk[v * site.board.length + u]!;
  return d >= min && d <= max;
};

/** Paints up to `count` buildings (each with its reflection) on the tiles `fits` accepts, apart from each other. */
function build(site: Site, count: number, terrain: TerrainId, owner: number | null, fits: (spot: Spot) => boolean): number {
  const { board, draw } = site;
  let done = 0;
  for (; done < count; done++) {
    const open = board.spots().filter((s) => free(site, s) && fits(s) && manhattan(s, board.partner(...s)) !== 1);
    if (!open.length) break;
    board.paint(...draw.pick(open), terrain, owner);
  }
  return done;
}

/** The headquarters near army 1's end, and its reflection. */
export function placeHq(board: Board, draw: Draw, plan: Plan): Spot | null {
  // Mostly at the very end of the map; some stand forward, for a shorter war.
  const deepest = plan.family === 'islands' || draw.chance(30) ? 3 : 1;
  const open = board.spots().filter(([u, v]) => u <= deepest && v >= 1 && v <= board.width - 2 && BUILDABLE.has(board.terrain(u, v)));
  // Off the middle row on a turning board: the two headquarters then face each other across a corner.
  const corner = open.filter(([, v]) => board.symmetry === 'mirror' || Math.abs(v - (board.width - 1) / 2) > 1);
  if (!open.length) return null;
  const hq = draw.pick(corner.length ? corner : open);
  board.paint(...hq, 'hq', 0);
  return hq;
}

/** How many of each building a plan asks for, per army unless named `pair`. */
function quota(draw: Draw, plan: Plan) {
  const medium = plan.size === 'medium';
  const lean = plan.economy === 'poor' ? -1 : plan.economy === 'rich' ? 1 : 0;
  const battle = plan.family === 'battle';
  return {
    bases: battle ? (draw.chance(55) ? 1 : 0) : Math.max(1, (medium ? draw.between(1, 2) + lean : draw.between(1, 2))),
    neutralBases: !battle && draw.chance(medium ? 40 : 20) ? 1 : 0,
    home: Math.max(1, (medium ? draw.between(3, 5) : draw.between(2, 3)) + lean - (battle ? 1 : 0)),
    owned: draw.chance(30) ? draw.between(1, 2) : 0,
    front: medium ? draw.between(1, 2) : draw.between(0, 1),
    axis: draw.between(0, 2),
  };
}

/** Ports stand on the shore of the one great sea, so that the two fleets can meet. */
function placePorts(site: Site, plan: Plan): void {
  const { board, draw } = site;
  const sea = largestSea(board);
  // A shore tile of army 1: open to that sea, with land behind it and no building beside it.
  const onShore = ([u, v]: Spot) => {
    const around = board.neighbours(u, v);
    return (
      board.homeHalf(u) &&
      (BUILDABLE.has(board.terrain(u, v)) || board.terrain(u, v) === 'shoal') &&
      around.every(([a, b]) => !isProperty(board.terrain(a, b))) &&
      around.some(([a, b]) => sea.has(b * board.length + a) && inOpenWater(board, a, b)) &&
      around.some(([a, b]) => !isWater(board.terrain(a, b)))
    );
  };
  for (const owner of draw.chance(35) ? [0, null] : [0]) {
    const open = board.spots().filter((s) => onShore(s) && near(site, s, 1, 14));
    if (open.length) board.paint(...draw.pick(open), 'port', owner);
  }
  if (plan.family === 'coast' && draw.chance(30)) build(site, 1, 'airport', null, (s) => near(site, s, 4, 12));
}

/** The tiles of the largest body of water ships can sail. */
export function largestSea(board: Board): Set<number> {
  const seen = new Set<number>();
  let best = new Set<number>();
  for (const [u, v] of board.spots()) {
    if (!isWater(board.terrain(u, v)) || seen.has(v * board.length + u)) continue;
    const body = new Set([v * board.length + u]);
    const queue: Spot[] = [[u, v]];
    for (let at = queue.pop(); at; at = queue.pop()) {
      for (const [a, b] of board.neighbours(...at)) {
        const i = b * board.length + a;
        if (!isWater(board.terrain(a, b)) || body.has(i)) continue;
        body.add(i);
        queue.push([a, b]);
      }
    }
    for (const i of body) seen.add(i);
    if (body.size > best.size) best = body;
  }
  return best;
}

/** Factories, cities and the plan's extras, around the headquarters already placed. */
export function placeProperties(board: Board, draw: Draw, plan: Plan, rules: Ruleset, hq: Spot): void {
  const site: Site = { board, draw, walk: board.travel(rules, 'boots', hq) };
  const n = quota(draw, plan);
  const middle = (board.length - 1) / 2;
  build(site, n.bases, 'base', 0, (s) => near(site, s, 2, 5));
  if (plan.airports) {
    build(site, 1, 'airport', 0, (s) => near(site, s, 2, 7));
    if (plan.size === 'medium' && draw.chance(30)) build(site, 1, 'airport', null, (s) => near(site, s, 5, 14));
  }
  if (plan.family === 'coast' || plan.family === 'islands') placePorts(site, plan);
  build(site, n.owned, 'city', 0, (s) => near(site, s, 2, 6));
  build(site, n.home, 'city', null, (s) => near(site, s, 2, 9));
  build(site, n.front, 'city', null, ([u, v]) => u >= middle - 3.5 && near(site, [u, v], 4, 40));
  if (board.symmetry === 'mirror' && board.length % 2 === 1) axisBuildings(board, draw, n.axis, 'city');
  build(site, n.neutralBases, 'base', null, (s) => s[0] >= middle - 4 && near(site, s, 5, 40));
  if (plan.comTowers) build(site, 1, 'comTower', null, (s) => near(site, s, 4, 40));
  if (plan.silos) build(site, 1, 'silo', null, (s) => near(site, s, 3, 14));
}

/** Buildings on a mirrored board's middle column, equally far from both armies. */
function axisBuildings(board: Board, draw: Draw, count: number, terrain: TerrainId): void {
  const u = (board.length - 1) / 2;
  for (let i = 0; i < count; i++) {
    const open = board.spots().filter(([a, b]) => a === u && BUILDABLE.has(board.terrain(a, b)) && board.neighbours(a, b).every(([c, d]) => !isProperty(board.terrain(c, d))));
    if (open.length) board.set(...draw.pick(open), terrain);
  }
}
