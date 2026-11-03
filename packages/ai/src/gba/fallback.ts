import type { UnitTypeId } from '@awm/engine';
import type { Outcome } from '../ds/context.js';
import { fillMoves, isShore } from '../ds/range.js';
import { isListed, occupied, reachCost, tileOf, type Actor, type Turn } from './context.js';
import { endStep, moveLimit, moveToward, SEARCH_RADIUS, waitAt } from './move.js';
import { board, LANDER_RIDE } from './ride.js';

/**
 * The fallback of a unit with no goal (sub_0805F4F8; AW1 0x08066018,
 * docs/research/gba-ai/modes.md § 6): on a map with a port, a unit a Lander
 * carries asks for one (request 3), boards one at hand, else walks to the
 * shore where a Lander that is not full arrives soonest and waits beside it.
 * Anywhere else, the end step.
 */

/** gUnknown_085767A0[type − 1] ≠ 0: types 1-11 and 13-15 (the land units, the Stealth's slot excepted). */
const LANDER_CARGO: ReadonlySet<UnitTypeId> = new Set([
  'infantry', 'mech', 'mdTank', 'megatank', 'tank', 'recon', 'apc', 'neotank', 'piperunner', 'artillery', 'rockets', 'blackBomb', 'antiAir', 'missiles',
]);

/** A zone value with no Lander to come (sub_0805A744 fills the plane with 0x7F). */
const NO_LANDER = 0x7f;

/**
 * sub_0805A6DC + sub_0805A744 (AW1 0x080617B8, 0x08061830): for every shoal
 * and port, the fewest Lander steps from one of the army's Landers with a free
 * slot (flood stopped by enemies, radius 120); 0x7F where none comes. Null
 * when the army has no such Lander.
 */
function landerZones(t: Turn): Int16Array | null {
  const landers = t.s.units.filter((u) => u.owner === t.me && u.type === 'lander' && u.carriedBy === null && u.cargo.length <= 1);
  if (!landers.length) return null;
  const zone = new Int16Array(t.s.width * t.s.height).fill(NO_LANDER);
  for (const l of landers) {
    fillMoves(t, l, t.s.width * l.y + l.x, SEARCH_RADIUS, true).forEach((c, idx) => {
      if (c >= 0 && isShore(t, idx) && c < zone[idx]!) zone[idx] = c;
    });
  }
  return zone;
}

/**
 * sub_0805A854 / sub_0805C128 (AW1 0x0806193C): the side of the shore tile to
 * wait on (left, right, up, down; the last wins): empty, reachable this turn,
 * not shoal nor port, and no property but the army's own.
 */
function besideShore(a: Actor, shore: number): number {
  const { s } = a.t;
  const x = shore % s.width;
  const y = Math.floor(shore / s.width);
  let side = -1;
  for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
    if (x + dx < 0 || y + dy < 0 || x + dx >= s.width || y + dy >= s.height) continue;
    const n = s.width * (y + dy) + x + dx;
    const tile = s.tiles[n]!;
    if (occupied(a, n) || reachCost(a, n) < 0 || isShore(a.t, n) || (isListed(tile.terrain) && tile.owner !== a.t.me)) continue;
    side = n;
  }
  return side;
}

/**
 * Steps 4-5: the shoal or port with the smallest `walk + Lander steps` (the
 * first in row-major order on ties, below 0x7F); beyond this turn's move, a
 * move toward it, else a wait beside it.
 */
function waitForLander(a: Actor): Outcome {
  const zone = landerZones(a.t);
  if (!zone) return endStep(a);
  const walk = fillMoves(a.t, a.u, tileOf(a), SEARCH_RADIUS, false);
  let best = NO_LANDER;
  let shore = -1;
  walk.forEach((c, idx) => {
    if (c < 0 || !isShore(a.t, idx) || zone[idx] === NO_LANDER || c + zone[idx]! >= best) return;
    best = c + zone[idx]!;
    shore = idx;
  });
  if (shore < 0) return endStep(a);
  if (walk[shore]! > moveLimit(a)) return moveToward(a, shore) ?? endStep(a);
  const side = besideShore(a, shore);
  return side < 0 ? endStep(a) : waitAt(a, side);
}

/** True when the fallback asks this unit to wait for a Lander (steps 1-2): a map with a port, a type a Lander carries. */
export const waitsForLander = (t: Turn, type: UnitTypeId) => (t.mix & 2) !== 0 && LANDER_CARGO.has(type);

/** sub_0805F4F8: wait for a Lander (request 3, board one at hand, go to the shore), else the end step. */
export function fallback(a: Actor): Outcome {
  if (!waitsForLander(a.t, a.u.type)) return endStep(a);
  a.t.requests.set(a.u.id, LANDER_RIDE);
  return board(a) ?? waitForLander(a);
}
