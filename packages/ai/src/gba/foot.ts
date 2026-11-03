import { isProperty, sameTeam, type TerrainId } from '@awm/engine';
import { firstOf, type Outcome } from '../ds/context.js';
import { pickAttack } from './attack.js';
import { seenAt, tileOf, type Actor } from './context.js';
import { searchFlood } from './modes.js';
import { endStep, moveToward } from './move.js';
import { requestRide } from './ride.js';
import { footJoin, guard } from './service.js';
import { siloTarget } from './silo.js';

/**
 * The foot soldiers' routines (docs/research/gba-ai/foot.md): the capture
 * routine of phase 1 (sub_0805D888; AW1 0x08064660) and the soldiers' step of
 * phase 9 (sub_0805DFF4; AW1 0x08064C44). Not ported: the T-Copter search of
 * a soldier with no goal (step 6, sub_0805C0AC) and the lander wait of the
 * fallback (sub_0805F4F8), which the end step stands in for.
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
    if (seenAt(a, idx)) continue;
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
 * Step 4 of phase 9 (sub_0804151C, sub_08058058, sub_08058144): the nearest
 * capturable property or AW2 silo of the search flood (the first entry on
 * ties) that at most `q` soldiers already head for, `q = soldiers /
 * profile[0x09]` (0 → profile[0x00]).
 */
export function footGoal(a: Actor, plane: Int16Array, claim: boolean): number {
  const { t } = a;
  const soldiers = t.s.units.filter((u) => u.owner === t.me && u.carriedBy === null && (u.type === 'infantry' || u.type === 'mech')).length;
  const q = (t.profile.footClaimDivisor ? Math.trunc(soldiers / t.profile.footClaimDivisor) : 0) || t.profile.minSoldiers;
  // The property list (sub_0804151C) then, in AW2, the missile silos at `max(0, cost − 5)` (sub_08058058).
  const list: [number, number][] = [];
  plane.forEach((d, idx) => {
    if (d >= 0 && capturable(a, idx)) list.push([idx, d]);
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

/** Phase 9: join, the capture routine again, attack when `row[0] > roll` (or a power runs), then walk to a property. */
export function soldierStep(a: Actor): Outcome {
  const fires = a.row.risk > a.roll || a.t.s.players[a.t.me]!.powerState !== 'none';
  return firstOf([
    () => footJoin(a),
    () => captureRoutine(a),
    () => (fires ? pickAttack(a) : null),
    () => {
      const plane = searchFlood(a);
      const goal = footGoal(a, plane, true);
      return goal < 0 ? endStep(a) : requestRide(a, goal, plane) ?? moveToward(a, goal) ?? endStep(a);
    },
  ]);
}
