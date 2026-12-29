import { isProperty, sameTeam, tileIndex, type GbaRide, type TerrainId } from '@awm/engine';
import { firstOf, type Outcome } from '../ds/context.js';
import { fillMoves } from '../ds/range.js';
import { pickAttack } from './attack.js';
import { div, mapUnit, soldierFires, tileOf, unownedTarget, type Actor } from './context.js';
import { fallback, waitsForLander } from './fallback.js';
import { offUnitFlood, searchFlood, wake } from './modes.js';
import { endStep, moveToward, SEARCH_RADIUS } from './move.js';
import { board, COPTER_RIDE, LANDER_RIDE, requestRide } from './ride.js';
import { footJoin, guard } from './service.js';
import { siloTarget } from './silo.js';

/**
 * The foot soldiers' routines (docs/research/gba-ai/foot.md): the capture
 * routine of phase 1 (sub_0805D888; AW1 0x08064660) and the soldiers' step of
 * phase 9 (sub_0805DFF4; AW1 0x08064C44).
 */

/** Capture scores over the move cost (sub_0805D888 step 4): HQ + 8, city, base, airport, port + 4, lab + 0. */
const BONUS: Partial<Record<TerrainId, number>> = { hq: 8, city: 4, base: 4, airport: 4, port: 4 };

/** sub_0804236C: a property the army's team does not own. */
function capturable(a: Actor, idx: number): boolean {
  const tile = a.t.s.tiles[idx]!;
  return isProperty(tile.terrain) && (tile.owner === null || !sameTeam(a.t.s, tile.owner, a.t.me));
}

/**
 * Steps 3-5: capture where it stands, else scan the reach in row-major order:
 * an empty missile silo fires at once at the picker's target (the first silo
 * wins, whatever the scan found before it); else the farthest reachable empty
 * property (HQ first), the first in row-major order on ties.
 */
function captureScan(a: Actor, target: number | null): Outcome {
  if (!a.st.captures) return null;
  const own = tileOf(a);
  if (capturable(a, own)) return { dest: own, then: { type: 'capture' } };
  const { s } = a.t;
  let best = -1;
  let dest = -1;
  for (const [idx, r] of [...a.moves.reach].sort((x, y) => x[0] - y[0])) {
    if (mapUnit(a, idx)) continue;
    if (target !== null && s.tiles[idx]!.terrain === 'silo') return { dest: idx, then: { type: 'launch', x: target % s.width, y: Math.floor(target / s.width) } };
    if (!capturable(a, idx)) continue;
    const v = r.cost + (BONUS[s.tiles[idx]!.terrain] ?? 0);
    if (v > best) {
      best = v;
      dest = idx;
    }
  }
  return dest >= 0 ? { dest, then: { type: 'capture' } } : null;
}

/** The capture routine: AW2's silo pickers (sub_0805C290, a draw on every call), the guard, then the capture scan. */
export function captureRoutine(a: Actor): Outcome {
  const target = siloTarget(a);
  return firstOf([() => guard(a), () => captureScan(a, target)]);
}

/**
 * Step 4 of phase 9 (sub_0804151C, sub_08058058, sub_08058144; AW1
 * ClaimNearestPropertyBelowLimit 0x0805F11C): the nearest capturable property
 * or AW2 silo of the search flood (the first entry on ties) that at most `q`
 * soldiers already head for, `q = soldiers / profile[0x09]`. AW2 takes
 * profile[0x00] for a quotient of 0 and counts the soldiers on the board; AW1
 * keeps the 0 and counts the carried ones too (CountOwnUnitsByRole 0x0805EFCC).
 */
export function footGoal(a: Actor, plane: Int16Array, claim: boolean): number {
  const { t } = a;
  const aw1 = t.game === 'aw1';
  const soldiers = t.s.units.filter((u) => u.owner === t.me && (aw1 || u.carriedBy === null) && (u.type === 'infantry' || u.type === 'mech')).length;
  const quotient = div(soldiers, t.profile.footClaimDivisor);
  const q = aw1 ? quotient : quotient || t.profile.minSoldiers;
  // The property list (sub_0804151C) then, in AW2, the missile silos at `max(0, cost − 5)` (sub_08058058).
  const list: [number, number][] = [];
  plane.forEach((d, idx) => {
    // AW1 lists the flood alone (ListCapturablePropertiesInRange), which a travel limit can end short of a property.
    if (!offUnitFlood(a, d) && capturable(a, idx)) list.push([idx, d]);
  });
  if (t.game === 'aw2') {
    plane.forEach((d, idx) => {
      if (d >= 0 && t.s.tiles[idx]!.terrain === 'silo') list.push([idx, Math.max(0, d - 5)]);
    });
  }
  let best = Infinity;
  let goal = -1;
  for (const [idx, d] of list) {
    if (d < best && t.claims.foot[idx]! <= q) {
      best = d;
      goal = idx;
    }
  }
  if (goal >= 0 && claim) t.claims.foot[goal]!++;
  return goal;
}

/**
 * sub_0805C0AC (AW1 0x08063138), for a soldier with no goal: when a T-Copter
 * flood from it still reaches a property the team does not own (sub_08059A0C),
 * the army's last empty T-Copter (slot order) its own flood (stopped by
 * enemies) reaches; -1 when none.
 */
function emptyCopter(a: Actor): number {
  const { t } = a;
  const from = tileOf(a);
  if (!fillMoves(t, { ...a.u, type: 'tCopter' }, from, SEARCH_RADIUS, false).some((c, idx) => c >= 0 && unownedTarget(t, idx))) return -1;
  const walk = fillMoves(t, a.u, from, SEARCH_RADIUS, true);
  let goal = -1;
  for (const u of t.s.units) {
    const idx = tileIndex(t.s, u.x, u.y);
    if (u.owner === t.me && u.type === 'tCopter' && u.carriedBy === null && !u.cargo.length && walk[idx]! >= 0) goal = idx;
  }
  return goal;
}

/**
 * Step 6, no goal (foot.md § 3): on a map with an airport, a T-Copter ride
 * (request 2), boarding one at hand, else a walk to an empty one; then the
 * fallback (on a map with a port: wait for a Lander).
 */
function noGoal(a: Actor): Outcome {
  if (a.t.mix & 1) {
    a.t.requests.set(a.u.id, COPTER_RIDE);
    const boarded = board(a);
    if (boarded) return boarded;
    const copter = emptyCopter(a);
    if (copter >= 0) return moveToward(a, copter) ?? endStep(a);
  }
  return fallback(a);
}

/** The request a soldier that acted with no goal left (the replay's reclaim): 2 while it walks to a T-Copter, else 3 when it waits for a Lander, else 2 on a map with an airport. */
export function noGoalRequest(a: Actor): GbaRide | null {
  const copterMap = (a.t.mix & 1) !== 0;
  if (copterMap && emptyCopter(a) >= 0) return COPTER_RIDE;
  if (waitsForLander(a.t, a.u.type)) return LANDER_RIDE;
  return copterMap ? COPTER_RIDE : null;
}

/** AW1 keeps a request across turns and drops it once a property is found, before asking again (DecideFootSoldierAction 0x08064C44). */
export function clearFoundRide(a: Actor): void {
  if (a.t.game === 'aw1') a.t.requests.delete(a.u.id);
}

/** Phase 9: join, the capture routine again, attack when the game's soldier fire test passes (AW2 `row[0] > roll`, AW1 `row[0] < roll`, see `soldierFires`; or a power runs), then walk to a property (step 6 without one, unless the level wakes it). */
export function soldierStep(a: Actor): Outcome {
  const fire = soldierFires(a);
  return firstOf([
    () => footJoin(a),
    () => captureRoutine(a),
    () => (fire ? pickAttack(a) : null),
    () => {
      const plane = searchFlood(a);
      const goal = footGoal(a, plane, true);
      if (goal >= 0) {
        clearFoundRide(a);
        return requestRide(a, goal, plane) ?? moveToward(a, goal) ?? endStep(a);
      }
      return wake(a, plane) ?? noGoal(a);
    },
  ]);
}
