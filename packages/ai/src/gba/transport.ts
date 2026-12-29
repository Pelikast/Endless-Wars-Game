import { fixesBug, isProperty, playerAt, tileIndex, unitById, type GbaRide, type Unit } from '@awm/engine';
import { phantom } from '../ds/kinds.js';
import { firstOf, type Outcome } from '../ds/context.js';
import { fillMoves, ringAround } from '../ds/range.js';
import { countsPhantoms, lastSide, mapUnit, occupied, passable, reserve, reservedOf, teamOwned, tileOf, unownedTarget, type Actor } from './context.js';
import { enemyHoldings, frontier } from './modes.js';
import { CLASS_ZERO, endStep, escape, floodRing, moveToward, RING, SEARCH_RADIUS } from './move.js';
import { fallback } from './fallback.js';
import { moveOf } from './ride.js';

/**
 * The APC and T-Copter routines (docs/research/gba-ai/transport.md § 1; AW1
 * at the addresses of § 3): phase 10 sends an empty one to a soldier that
 * asked for a ride (sub_0805DCA4), phase 11 drops the cargo next to a property
 * (sub_0805DCD4), phase 12 drives a loaded one toward a property
 * (sub_0805DFB8).
 */

/** The requests each kind answers (gUnknown_0816D9AC, `[kind × 4 + request]`): the APC the APC rides, the T-Copter every ride. */
const ANSWERS: Record<'apc' | 'tCopter', ReadonlySet<number>> = { apc: new Set([1]), tCopter: new Set([1, 2, 3]) };

/**
 * Whether the transport may load and unload on a tile. AW1 reads its own table (canUnloadOnTerrain, unit table +0x50):
 * the ground the transport and a soldier can both stand on, so no sea nor reef for a T-Copter.
 */
function unloadsOn(a: Actor, idx: number): boolean {
  return passable(a, idx) && (a.t.game === 'aw2' || passable(a, idx, { ...a.u, type: 'infantry' }));
}

/**
 * The meeting tile for one soldier: in its reach (Infantry costs, its move,
 * stopped by enemies), empty, open to the transport, not one of the team's
 * factories, the lowest transport flood value at most `bound` (the later tile
 * on ties); unreached tiles read -1 and pass. The factories are the properties
 * a guard does not keep (gUnknown_085767B8 ≠ 0; AW1 0x083B7BC0, which leaves
 * the airport out: FindFootSoldierPickupCell 0x08061A60).
 */
function meetingTile(a: Actor, plane: Int16Array, soldier: Unit, move: number, bound: number): number {
  const { t } = a;
  const reach = fillMoves(t, { ...soldier, type: 'infantry' }, tileIndex(t.s, soldier.x, soldier.y), move, true);
  let best = bound;
  let tile = -1;
  for (let idx = 0; idx < reach.length; idx++) {
    if (reach[idx]! < 0 || plane[idx]! > best || occupied(a, idx) || !unloadsOn(a, idx)) continue;
    if (teamOwned(t, idx) && !CLASS_ZERO[t.game].has(t.s.tiles[idx]!.terrain)) continue;
    tile = idx;
    best = plane[idx]!;
  }
  return tile;
}

/** A soldier a transport may be sent to: a unit, or a dead one's slot that kept its request. */
interface Rider {
  unit: Unit;
  slot: number;
  ride: GbaRide | undefined;
  /** Its movement, worked out only for a soldier the transport may go to. */
  move: () => number;
}

/**
 * The army's riders in slot order. AW1's walk takes every slot whose type is
 * Infantry, Mech or nothing (FindFootSoldierPickupCell 0x08061A60): carried
 * soldiers on their boarding tile (it tests no flag, so map-loaded ones too),
 * and the slots of dead units, which have no movement left, so only their own
 * tile can be the meeting (left out of an AW1 game with `deadRiders` fixed).
 */
function riders(a: Actor): Rider[] {
  const { t } = a;
  const aw1 = t.game === 'aw1';
  const rider = (u: Unit): Rider => ({ unit: u, slot: u.slot ?? 0, ride: t.requests.get(u.id), move: () => moveOf(t, u.type, tileIndex(t.s, u.x, u.y)) });
  const carried = countsPhantoms(t);
  const live = t.s.units.filter((u) => u.owner === t.me && (carried || u.carriedBy === null) && (u.type === 'infantry' || u.type === 'mech')).map(rider);
  const dead = aw1 && !fixesBug(t.s, 'deadRiders') ? playerAt(t.s, t.me).gbaDeadRides ?? [] : [];
  if (!dead.length) return live;
  const ghosts = dead.map((d): Rider => {
    const unit = { ...phantom(t.s.width, 'infantry', tileIndex(t.s, d.x, d.y), t.me), id: d.id };
    return { unit, slot: d.slot, ride: d.ride, move: () => 0 };
  });
  return [...live, ...ghosts].sort((x, y) => x.slot - y.slot);
}

/**
 * sub_0805A9AC: the soldiers (slot order) with a request this kind answers
 * and no transport assigned, standing where the transport's flood is at most
 * the best meeting so far; the last meeting found wins. The original then
 * marks the unit on the meeting tile as served: the tile is empty, so it
 * marks slot 0 of the army, which AW1 gives no unit (no effect). AW2's port
 * reads that mark as the army's first unit (gUnknown_03004730[0]). An AW1
 * game with this fixed (`servedRider`) marks the soldier met.
 */
function riderMeeting(a: Actor, plane: Int16Array): number {
  const { t } = a;
  const answers = ANSWERS[a.u.type === 'apc' ? 'apc' : 'tCopter'];
  let best = 0x7fff;
  let meeting = -1;
  let met: Unit | undefined;
  for (const { unit, ride, move } of riders(a)) {
    if (t.claims.escort.get(unit.id) || !answers.has(ride ?? 0) || plane[tileIndex(t.s, unit.x, unit.y)]! > best) continue;
    const tile = meetingTile(a, plane, unit, move(), 0x7fff);
    if (tile < 0) continue;
    meeting = tile;
    met = unit;
    best = plane[tile]!;
  }
  let marked = t.game === 'aw1' ? undefined : t.s.units.find((u) => u.owner === t.me);
  if (t.game === 'aw1' && fixesBug(t.s, 'servedRider')) marked = met;
  if (meeting >= 0 && marked) t.claims.escort.set(marked.id, (t.claims.escort.get(marked.id) ?? 0) + 1);
  return meeting;
}

/** sub_0805EB58 (AW1 MoveTransportToNearestLoadingCell 0x080656A8): an empty T-Copter with no rider leaves the team's property for the nearest reachable empty tile off it where it may load (the later on ties). */
function leaveProperty(a: Actor): Outcome {
  let best = 0x7fff;
  let goal = -1;
  for (const [idx, r] of [...a.moves.reach].sort((x, y) => x[0] - y[0])) {
    if (occupied(a, idx) || teamOwned(a.t, idx) || !unloadsOn(a, idx) || r.cost > best) continue;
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
  if (reservedOf(a.t, a.u) || (a.u.type !== 'apc' && a.u.type !== 'tCopter')) return null;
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
  return lastSide(a, target, (n) => a.moves.reach.has(n) && !(n !== tileOf(a) && mapUnit(a, n)) && passable(a, n, cargo));
}

/**
 * sub_0805DCD4 (phase 11, and first in phase 12): drop the cargo onto the
 * property the team does not own with the highest value in the reach and its
 * ring (the ring first, then the costliest tile; the first in row-major order
 * on ties), else onto the first frontier tile; the drop claims the property
 * for the soldiers. A drop side in column 0 is refused (`stand x > 0`).
 * AW1 (TryUnloadTransport 0x08064960) claims the property of the tile the
 * transport stops on instead, not of the drop; on a tile that is none, the
 * count goes before the property array (entry -1) and nothing reads it. An
 * AW1 game may have either fixed (`dropColumn`, `dropClaim`).
 */
export function unload(a: Actor): Outcome {
  const { t } = a;
  const places = reservedOf(t, a.u);
  if (!places || (a.u.type !== 'apc' && a.u.type !== 'tCopter')) return null;
  const cargo = a.u.cargo[0] === undefined ? undefined : unitById(t.s, a.u.cargo[0]);
  // With a place counted and no one aboard, the cartridge still looks for a drop, testing the transport's own unload terrain.
  const stands: Unit = cargo ?? { ...a.u, type: 'infantry' };
  const reach = [...a.moves.reach.keys()];
  const plane = new Map<number, number>(reach.map((i) => [i, a.moves.reach.get(i)!.cost]));
  for (const i of ringAround(t, reach)) plane.set(i, RING);
  const tiles = [...plane.keys()].sort((x, y) => x - y);
  const column0 = t.game === 'aw1' && fixesBug(t.s, 'dropColumn');
  const pick = (value: (idx: number) => number): [number, number] | null => {
    let best = 0;
    let found: [number, number] | null = null;
    for (const idx of tiles) {
      // sub_08058DEC also asks the transport's costs for the target; the cargo's are the engine's (a drop onto ground it cannot hold is refused).
      if (value(idx) <= best || occupied(a, idx) || !passable(a, idx) || !passable(a, idx, stands)) continue;
      const side = dropSide(a, idx, stands);
      if (side < 0) continue;
      found = [idx, side];
      best = value(idx);
    }
    return found && (found[1] % t.s.width > 0 || column0) ? found : null;
  };
  const front = frontier(t, a.u);
  const property = pick((idx) => (isProperty(t.s.tiles[idx]!.terrain) && !teamOwned(t, idx) ? plane.get(idx)! : 0));
  const drop = property ?? pick((idx) => front[idx]!);
  if (!drop) return null;
  const [target, side] = drop;
  const claimed = t.game === 'aw1' && !fixesBug(t.s, 'dropClaim') ? side : target;
  if (property && isProperty(t.s.tiles[claimed]!.terrain)) t.claims.foot[claimed]!++;
  reserve(t, a.u, places - 1);
  if (!cargo) return { dest: side, then: { type: 'wait' } };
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
    if (d < 0 || !unownedTarget(t, idx) || t.claims.foot[idx]! > q || d > best) return;
    best = d;
    goal = idx;
  });
  if (goal >= 0) t.claims.foot[goal]!++;
  return goal;
}

/**
 * Phase 12 (sub_080598BC APC, sub_08059978 T-Copter): the drop first, then
 * toward a property; an APC with none on a map whose only facilities are
 * ports waits for a Lander (the fallback); then the end step.
 */
export function loadedTransport(a: Actor): Outcome {
  if (!reservedOf(a.t, a.u)) return null;
  const apc = a.u.type === 'apc';
  return firstOf([
    () => unload(a),
    () => {
      const goal = propertyTarget(a, apc ? a.t.profile.apcClaimDivisor : a.t.profile.tCopterClaimDivisor);
      if (goal >= 0) return moveToward(a, goal);
      // sub_080598BC: request 3, a Lander at hand, then the fallback (which asks and boards again before going to the shore).
      return apc && a.t.mix === 2 ? fallback(a) : null;
    },
    () => endStep(a),
  ]);
}
