import { isProperty, tileIndex, tileMoveCost, unitById, type Unit } from '@awm/engine';
import { firstOf, type Outcome } from '../ds/context.js';
import { fillMoves, ringAround } from '../ds/range.js';
import { isEnemy, seenAt, tileOf, type Actor, type Turn } from './context.js';
import { enemyHoldings, frontier } from './modes.js';
import { endStep, escape, floodRing, moveToward, RING, SEARCH_RADIUS } from './move.js';
import { board, LANDER_RIDE, moveOf } from './ride.js';

/**
 * The APC and T-Copter routines (docs/research/gba-ai/transport.md § 1; AW1
 * at the addresses of § 3): phase 10 sends an empty one to a soldier that
 * asked for a ride (sub_0805DCA4), phase 11 drops the cargo next to a property
 * (sub_0805DCD4), phase 12 drives a loaded one toward a property
 * (sub_0805DFB8).
 */

/** The requests each kind answers (gUnknown_0816D9AC, `[kind × 4 + request]`): the APC the APC rides, the T-Copter every ride. */
const ANSWERS: Record<'apc' | 'tCopter', ReadonlySet<number>> = { apc: new Set([1]), tCopter: new Set([1, 2, 3]) };

/** Any unit standing on the tile (the map's unit plane, which the original reads whatever the fog), the actor excepted. */
const occupied = (a: Actor, idx: number) => a.t.s.units.some((u) => u.carriedBy === null && u.id !== a.u.id && tileIndex(a.t.s, u.x, u.y) === idx);
const passable = (a: Actor, idx: number, u: Unit = a.u) => tileMoveCost(a.t.s, a.t.rules, u, idx % a.t.s.width, Math.floor(idx / a.t.s.width)) > 0;
/** sub_08026FD0: a tile its team owns. */
const teamOwned = (t: Turn, idx: number) => {
  const owner = t.s.tiles[idx]!.owner;
  return owner !== null && !isEnemy(t, owner);
};
/** gUnknown_085767B8 ≠ 0: the factories (and silos, which nobody owns). */
const FACTORY_CLASS = new Set(['base', 'airport', 'port']);

/**
 * The meeting tile for one soldier: in its reach (Infantry costs, its move,
 * stopped by enemies), empty, open to the transport, not one of the team's
 * factories, the lowest transport flood value at most `bound` (the later tile
 * on ties); unreached tiles read -1 and pass.
 */
function meetingTile(a: Actor, plane: Int16Array, soldier: Unit, bound: number): number {
  const { t } = a;
  const from = tileIndex(t.s, soldier.x, soldier.y);
  const reach = fillMoves(t, { ...soldier, type: 'infantry' }, from, moveOf(t, soldier.type, from), true);
  let best = bound;
  let tile = -1;
  for (let idx = 0; idx < reach.length; idx++) {
    if (reach[idx]! < 0 || plane[idx]! > best || occupied(a, idx) || !passable(a, idx)) continue;
    if (teamOwned(t, idx) && FACTORY_CLASS.has(t.s.tiles[idx]!.terrain)) continue;
    tile = idx;
    best = plane[idx]!;
  }
  return tile;
}

/**
 * sub_0805A9AC: the soldiers (slot order) with a request this kind answers
 * and no transport assigned, standing where the transport's flood is at most
 * the best meeting so far; the last meeting found wins. The original then
 * marks the unit on the meeting tile as served: the tile is empty, so it
 * marks the army's first slot (gUnknown_03004730[0]), and the replay does
 * the same.
 */
function riderMeeting(a: Actor, plane: Int16Array): number {
  const { t } = a;
  const answers = ANSWERS[a.u.type === 'apc' ? 'apc' : 'tCopter'];
  let best = 0x7fff;
  let meeting = -1;
  for (const u of t.s.units) {
    if (u.owner !== t.me || u.carriedBy !== null || (u.type !== 'infantry' && u.type !== 'mech') || t.claims.escort.get(u.id)) continue;
    if (!answers.has(t.requests.get(u.id) ?? 0) || plane[tileIndex(t.s, u.x, u.y)]! > best) continue;
    const tile = meetingTile(a, plane, u, 0x7fff);
    if (tile < 0) continue;
    meeting = tile;
    best = plane[tile]!;
  }
  const first = t.s.units.find((u) => u.owner === t.me);
  if (meeting >= 0 && first) t.claims.escort.set(first.id, (t.claims.escort.get(first.id) ?? 0) + 1);
  return meeting;
}

/** sub_0805EB58: an empty T-Copter with no rider leaves the team's property for the nearest reachable empty tile off it (the later on ties). */
function leaveProperty(a: Actor): Outcome {
  let best = 0x7fff;
  let goal = -1;
  for (const [idx, r] of [...a.moves.reach].sort((x, y) => x[0] - y[0])) {
    if (occupied(a, idx) || teamOwned(a.t, idx) || !passable(a, idx) || r.cost > best) continue;
    best = r.cost;
    goal = idx;
  }
  return goal >= 0 ? moveToward(a, goal) : null;
}

/**
 * Phase 10 (sub_08059760 APC, sub_08059824 T-Copter): toward a soldier's
 * meeting tile; none: the escape when `row[1] > roll`, then the end step (the
 * APC's attack check finds nothing: it has no weapon), the T-Copter first
 * leaving the team's property.
 */
export function emptyTransport(a: Actor): Outcome {
  if (a.u.cargo.length || (a.u.type !== 'apc' && a.u.type !== 'tCopter')) return null;
  const meeting = riderMeeting(a, floodRing(a.t, a.u, tileOf(a), a.u.type === 'apc'));
  if (meeting >= 0) return moveToward(a, meeting) ?? endStep(a);
  return firstOf([() => (a.row.careful > a.roll ? escape(a) : null), () => (a.u.type === 'tCopter' ? leaveProperty(a) : null), () => endStep(a)]);
}

/**
 * sub_08058DEC: the side of `target` to drop from (left, right, up, down; the
 * last wins): reachable this turn, empty, open to the transport. The engine
 * also asks that the cargo could stand there (no drop from over the sea).
 */
function dropSide(a: Actor, target: number, cargo: Unit): number {
  const { s } = a.t;
  const x = target % s.width;
  const y = Math.floor(target / s.width);
  let side = -1;
  for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
    if (x + dx < 0 || y + dy < 0 || x + dx >= s.width || y + dy >= s.height) continue;
    const n = tileIndex(s, x + dx, y + dy);
    if (!a.moves.reach.has(n) || (n !== tileOf(a) && seenAt(a, n)) || !passable(a, n, cargo)) continue;
    side = n;
  }
  return side;
}

/**
 * sub_0805DCD4 (phase 11, and first in phase 12): drop the cargo onto the
 * property the team does not own with the highest value in the reach and its
 * ring (the ring first, then the costliest tile; the first in row-major order
 * on ties), else onto the first frontier tile; the drop claims the property
 * for the soldiers. A drop side in column 0 is refused (`stand x > 0`).
 */
export function unload(a: Actor): Outcome {
  const { t } = a;
  const cargo = a.u.cargo[0] === undefined ? undefined : unitById(t.s, a.u.cargo[0]);
  if (!cargo || (a.u.type !== 'apc' && a.u.type !== 'tCopter')) return null;
  const reach = [...a.moves.reach.keys()];
  const plane = new Map<number, number>(reach.map((i) => [i, a.moves.reach.get(i)!.cost]));
  for (const i of ringAround(t, reach)) plane.set(i, RING);
  const tiles = [...plane.keys()].sort((x, y) => x - y);
  const pick = (value: (idx: number) => number): [number, number] | null => {
    let best = 0;
    let found: [number, number] | null = null;
    for (const idx of tiles) {
      // sub_08058DEC also asks the transport's costs for the target; the cargo's are the engine's (a drop onto ground it cannot hold is refused).
      if (value(idx) <= best || occupied(a, idx) || !passable(a, idx) || !passable(a, idx, cargo)) continue;
      const side = dropSide(a, idx, cargo);
      if (side < 0) continue;
      found = [idx, side];
      best = value(idx);
    }
    return found && found[1] % t.s.width > 0 ? found : null;
  };
  const front = frontier(t, a.u);
  const property = pick((idx) => (isProperty(t.s.tiles[idx]!.terrain) && !teamOwned(t, idx) ? plane.get(idx)! : 0));
  const drop = property ?? pick((idx) => front[idx]!);
  if (!drop) return null;
  if (property) t.claims.foot[property[0]]!++;
  const [target, side] = drop;
  return { dest: side, then: { type: 'unload', drops: [{ unit: cargo.id, x: target % t.s.width, y: Math.floor(target / t.s.width) }] } };
}

/**
 * sub_08059A0C + sub_08059B4C: the nearest property (or silo) the team does
 * not own in the transport's flood (radius 120, the later on ties) that at
 * most `soldiers / min(divisor, enemy holdings)` units already head for (the
 * soldiers' counter), claimed.
 */
function propertyTarget(a: Actor, divisor: number): number {
  const { t } = a;
  const plane = fillMoves(t, a.u, tileOf(a), SEARCH_RADIUS, false);
  const soldiers = t.s.units.filter((u) => u.owner === t.me && (u.type === 'infantry' || u.type === 'mech')).length;
  const by = Math.min(divisor, enemyHoldings(t));
  const q = by === 0 ? 0 : Math.trunc(soldiers / by);
  let best = Infinity;
  let goal = -1;
  plane.forEach((d, idx) => {
    const terrain = t.s.tiles[idx]!.terrain;
    if (d < 0 || !(isProperty(terrain) || terrain === 'silo') || teamOwned(t, idx) || t.claims.foot[idx]! > q || d > best) return;
    best = d;
    goal = idx;
  });
  if (goal >= 0) t.claims.foot[goal]!++;
  return goal;
}

/**
 * Phase 12 (sub_080598BC APC, sub_08059978 T-Copter): the drop first, then
 * toward a property; an APC with none on a map whose only facilities are
 * ports asks for a lander and boards one at hand; then the end step.
 */
export function loadedTransport(a: Actor): Outcome {
  if (!a.u.cargo.length) return null;
  const apc = a.u.type === 'apc';
  return firstOf([
    () => unload(a),
    () => {
      const goal = propertyTarget(a, apc ? a.t.profile.apcClaimDivisor : a.t.profile.tCopterClaimDivisor);
      if (goal >= 0) return moveToward(a, goal);
      if (apc && a.t.mix === 2) {
        a.t.requests.set(a.u.id, LANDER_RIDE);
        return board(a);
      }
      return null;
    },
    () => endStep(a),
  ]);
}
