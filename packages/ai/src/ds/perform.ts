import { attackRange, type Then, type Unit } from '@awm/engine';
import { movedTo, visibleUnitAt } from '../options.js';
import { isEnemy, STAY, takeable, tileOf, type Actor, type Outcome } from './context.js';
import { neighbours } from './range.js';
import { attackScore, SAFE } from './score.js';

/**
 * AiUnit_PerformAction and AiUnit_AdjustAction (ai_perform_action.c,
 * ai_unit_target.c): what a step's decision becomes. A wait turns into an
 * attack on an enemy next to the end tile when the attacker loses less than
 * 10 HP, into a capture for a foot soldier on a property; a wait on the
 * unit's own tile is no action at all (the unit is taken again by later
 * phases).
 */

/** The visible enemy unit on a tile, if any. */
export function enemyAt(a: Actor, idx: number): Unit | undefined {
  const { s } = a.t;
  const o = visibleUnitAt(s, a.t.view, idx % s.width, Math.floor(idx / s.width), a.u.id);
  return o && isEnemy(a.t, o) ? o : undefined;
}

/** Strike `target` from `dest` (action 4: an attack is never adjusted). */
export const attackFrom = (dest: number, target: Unit): Outcome => ({ dest, then: { type: 'attack', x: target.x, y: target.y } });

/** AiUnit_FindBestAdjacentTarget: the best safe hit on a neighbour of `dest`; strict compare, the first wins ties. */
function bestAdjacentTarget(a: Actor, dest: number): Unit | null {
  let best: Unit | null = null;
  let bestScore = 0;
  for (const n of neighbours(a.t, dest)) {
    const e = enemyAt(a, n);
    if (!e) continue;
    const score = attackScore(a, dest, e, SAFE);
    if (score > bestScore) {
      best = e;
      bestScore = score;
    }
  }
  return best;
}

/** AiUnit_PickIndirectTarget: the best safe shot from the unit's own tile (strict compare). */
export function bestIndirectTarget(a: Actor, flags: number, strict: boolean): Unit | null {
  const { s, rules } = a.t;
  const [minR, maxR] = attackRange(s, rules, movedTo(a.u, a.u.x, a.u.y));
  let best: Unit | null = null;
  let bestScore = 0;
  for (let y = a.u.y - maxR; y <= a.u.y + maxR; y++) {
    for (let x = a.u.x - maxR; x <= a.u.x + maxR; x++) {
      const d = Math.abs(x - a.u.x) + Math.abs(y - a.u.y);
      if (x < 0 || y < 0 || x >= s.width || y >= s.height || d < minR || d > maxR) continue;
      const e = enemyAt(a, y * s.width + x);
      if (!e) continue;
      const score = attackScore(a, tileOf(a), e, flags);
      if (score > bestScore || (!strict && score && score === bestScore)) {
        best = e;
        bestScore = score;
      }
    }
  }
  return best;
}

/** AiUnit_PerformAction(dest, then): adjusts a wait, then records it (or stays). */
export function perform(a: Actor, dest: number, then: Then): Outcome {
  let next = then;
  const own = tileOf(a);
  if (next.type === 'wait' && !a.step.noAdjust) {
    const target = a.st.minRange === 1 ? bestAdjacentTarget(a, dest) : dest === own && a.st.minRange > 1 ? bestIndirectTarget(a, SAFE, true) : null;
    if (target) next = { type: 'attack', x: target.x, y: target.y };
  }
  // AiUnit_UpgradeWaitAction: a foot soldier stopping on a property takes it.
  if (next.type === 'wait' && a.st.captures && takeable(a.t, dest)) next = { type: 'capture' };
  if (next.type === 'wait' && dest === own) {
    a.t.stayed.add(a.u.id);
    return STAY;
  }
  return { dest, then: next };
}
