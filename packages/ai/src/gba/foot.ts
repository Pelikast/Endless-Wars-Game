import { isProperty, sameTeam, type TerrainId } from '@awm/engine';
import { firstOf, type Outcome } from '../ds/context.js';
import { pickAttack } from './attack.js';
import { seenAt, tileOf, type Actor } from './context.js';
import { searchFlood } from './modes.js';
import { endStep, moveToward } from './move.js';
import { footJoin, guard } from './service.js';

/**
 * The foot soldiers' routines (docs/research/gba-ai/foot.md): the capture
 * routine of phase 1 (sub_0805D888; AW1 0x08064660) and the soldiers' step of
 * phase 9 (sub_0805DFF4; AW1 0x08064C44). Left for stage 4 (transports):
 * AW2's silo pickers (their `rand % 3` is drawn), the ride requests
 * (sub_0805BFDC) and the T-Copter search of a soldier with no goal.
 */

/** Capture scores over the move cost (sub_0805D888 step 4): HQ + 8, city, base, airport, port + 4, lab + 0. */
const BONUS: Partial<Record<TerrainId, number>> = { hq: 8, city: 4, base: 4, airport: 4, port: 4 };

/** sub_0804236C: a property the army's team does not own. */
function capturable(a: Actor, idx: number): boolean {
  const tile = a.t.s.tiles[idx]!;
  return isProperty(tile.terrain) && (tile.owner === null || !sameTeam(a.t.s, tile.owner, a.t.me));
}

/** Steps 3-5: capture where it stands, else the farthest reachable empty property (HQ first), the first in row-major order on ties. */
function captureScan(a: Actor): Outcome {
  if (!a.st.captures) return null;
  const own = tileOf(a);
  if (capturable(a, own)) return { dest: own, then: { type: 'capture' } };
  let best = -1;
  let dest = -1;
  for (const [idx, r] of [...a.moves.reach].sort((x, y) => x[0] - y[0])) {
    if (!capturable(a, idx) || seenAt(a, idx)) continue;
    const v = r.cost + (BONUS[a.t.s.tiles[idx]!.terrain] ?? 0);
    if (v > best) {
      best = v;
      dest = idx;
    }
  }
  return dest >= 0 ? { dest, then: { type: 'capture' } } : null;
}

/** The capture routine: AW2's silo draw (sub_0805C290, on every call), the guard, then the capture scan. */
export function captureRoutine(a: Actor): Outcome {
  if (a.t.game === 'aw2') a.rng.below(3);
  return firstOf([() => guard(a), () => captureScan(a)]);
}

/**
 * Step 4 of phase 9 (sub_0804151C, sub_08058144): the nearest capturable
 * property of the search flood (the first on ties) that at most `q` soldiers
 * already head for, `q = soldiers / profile[0x09]` (0 → profile[0x00]).
 */
export function footGoal(a: Actor, plane: Int16Array, claim: boolean): number {
  const { t } = a;
  const soldiers = t.s.units.filter((u) => u.owner === t.me && u.carriedBy === null && (u.type === 'infantry' || u.type === 'mech')).length;
  const q = (t.profile.footClaimDivisor ? Math.trunc(soldiers / t.profile.footClaimDivisor) : 0) || t.profile.minSoldiers;
  let best = Infinity;
  let goal = -1;
  plane.forEach((d, idx) => {
    if (d >= 0 && d < best && capturable(a, idx) && t.claims.foot[idx]! <= q) {
      best = d;
      goal = idx;
    }
  });
  if (goal >= 0 && claim) t.claims.foot[goal]!++;
  return goal;
}

/** Phase 9: join, the capture routine again, attack when `row[0] > roll` (or a power runs), then walk to a property. */
export function soldierStep(a: Actor): Outcome {
  const fires = a.row.risk > a.roll || a.t.s.players[a.t.me]!.powerState !== 'none';
  return firstOf([
    () => footJoin(a),
    () => captureRoutine(a),
    () => (fires ? pickAttack(a) : null),
    () => {
      const goal = footGoal(a, searchFlood(a), true);
      return goal < 0 ? endStep(a) : moveToward(a, goal) ?? endStep(a);
    },
  ]);
}
