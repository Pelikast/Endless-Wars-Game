/** Roads that link the places of army 1 to each other and to the enemy, through the crossings. */
import { isProperty, type TerrainId } from '@awm/engine';
import type { Board, Spot } from './grid.js';
import type { Draw } from './random.js';

/** What it costs a road builder to cross a tile; absent: no road there. */
const TOLL: Partial<Record<TerrainId, number>> = { road: 2, bridge: 2, plain: 4, shoal: 7, wood: 6, mountain: 20 };

/** The cheapest way for a road from `from` to `to`, both included; a little noise makes it wander. */
function route(board: Board, draw: Draw, from: Spot, to: Spot): Spot[] {
  const key = ([u, v]: Spot) => v * board.length + u;
  const noise = board.spots().map(() => draw.int(4));
  const cost = new Map<number, number>([[key(from), 0]]);
  const prev = new Map<number, Spot>();
  const open: Spot[] = [from];
  while (open.length) {
    let best = 0;
    for (let i = 1; i < open.length; i++) if (cost.get(key(open[i]!))! < cost.get(key(open[best]!))!) best = i;
    const at = open.splice(best, 1)[0]!;
    if (at[0] === to[0] && at[1] === to[1]) break;
    for (const next of board.neighbours(...at)) {
      const terrain = board.terrain(...next);
      const toll = isProperty(terrain) ? 5 : TOLL[terrain];
      if (toll === undefined) continue;
      // A new road beside another one would pave a whole field: join it or keep away.
      const beside = terrain !== 'road' && board.neighbours(...next).some(([u, v]) => key([u, v]) !== key(at) && board.terrain(u, v) === 'road');
      const total = cost.get(key(at))! + toll + noise[key(next)]! + (beside ? 4 : 0);
      if (total >= (cost.get(key(next)) ?? Infinity)) continue;
      cost.set(key(next), total);
      prev.set(key(next), at);
      open.push(next);
    }
  }
  const path: Spot[] = [to];
  for (let at = prev.get(key(to)); at; at = prev.get(key(at))) path.push(at);
  return path;
}

/** Maps without a bridge or a pass to lead to go without any road now and then. */
const ROADLESS = 30;

/**
 * The reflection of every road is laid with it, so army 1's ways are enough: on a turning board its
 * ways through both crossings, or to the centre, each make one whole road from headquarters to headquarters.
 */
export function layRoads(board: Board, draw: Draw, hq: Spot, crossings: readonly Spot[]): void {
  if (!crossings.length && draw.chance(ROADLESS)) return;
  const lay = (from: Spot, to: Spot) => {
    for (const [u, v] of route(board, draw, from, to)) {
      const t = board.terrain(u, v);
      if (t === 'plain' || t === 'wood') board.paint(u, v, 'road');
    }
  };
  const sites = [...board.find('base', 0), ...board.find('airport', 0)];
  for (const site of sites) if (draw.chance(45)) lay(hq, site);
  const turning = board.symmetry === 'rotate';
  if (!crossings.length) {
    const centre: Spot = [Math.floor((board.length - 1) / 2), Math.floor((board.width - 1) / 2)];
    lay(hq, centre);
    lay(centre, board.partner(...centre));
    return;
  }
  for (const crossing of crossings) {
    lay(hq, crossing);
    if (turning) lay(hq, board.partner(...crossing));
    // On a mirrored board the way goes on over the no man's land to the other crossing.
    else lay(crossing, board.partner(...crossing));
  }
}
