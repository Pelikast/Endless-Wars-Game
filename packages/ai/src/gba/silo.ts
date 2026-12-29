import { aw2BlastTarget, tileIndex } from '@awm/engine';
import { isEnemy, type Actor } from './context.js';

/**
 * AW2's missile silo picker (docs/research/gba-ai/foot.md § 2): sub_0805C290
 * draws `rand % 3` on every call of the capture routine and scores each enemy
 * unit, carried ones included, as a blast centre (`aw2BlastTarget`, shared with
 * Sturm's meteor).
 */

/** sub_0805C290: the target unit's tile for a silo, or null (AW1 has no silos and draws nothing). */
export function siloTarget(a: Actor): number | null {
  if (a.t.game !== 'aw2') return null;
  const aim = a.rng.below(3);
  const { s, rules, me, view } = a.t;
  const centres = s.units.filter((u) => isEnemy(a.t, u.owner));
  const target = aw2BlastTarget(s, rules, me, aim, centres, view.vis);
  return target ? tileIndex(s, target.x, target.y) : null;
}
