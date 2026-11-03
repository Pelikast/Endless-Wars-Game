import { canSeeUnit, inBounds, tileIndex, unitCost, type Unit } from '@awm/engine';
import { isEnemy, type Actor } from './context.js';

/**
 * AW2's missile silo pickers (docs/research/gba-ai/foot.md § 2): sub_0805C290
 * draws `rand % 3` on every call of the capture routine and runs one of
 * sub_0805C2DC (HP × price / 100), sub_0805C514 (HP) or sub_0805C720 (HP ×
 * price / 100, doubled for indirect units). Each enemy unit is a blast centre
 * (radius 2 diamond, sub_0801F9C0); the units in the blast the army sees,
 * over 10 HP and not dived Subs, add their value (enemies) or take it away
 * (the team's own). The centre with the highest sum above 0 is the target
 * (the first in slot order on ties).
 */

type Value = (a: Actor, u: Unit) => number;

/** sub_08042C9C / 10: the price in hundreds, with the acting army's CO cost. */
const hundreds = (a: Actor, u: Unit) => Math.trunc(unitCost(a.t.s, a.t.rules, a.t.me, u.type) / 100);

const PICKERS: readonly Value[] = [
  (a, u) => u.hp * hundreds(a, u),
  (_a, u) => u.hp,
  (a, u) => u.hp * hundreds(a, u) * (a.t.rules.units[u.type]!.minRange > 1 ? 2 : 1),
];

/** The units a blast at (x, y) hits that count: seen by the army, over 10 HP, not a dived Sub. */
function blastUnits(a: Actor, x: number, y: number): Unit[] {
  const { s, view } = a.t;
  return s.units.filter((u) => {
    if (u.carriedBy !== null || Math.abs(u.x - x) + Math.abs(u.y - y) > 2 || !inBounds(s, u.x, u.y)) return false;
    if (view.vis[tileIndex(s, u.x, u.y)] !== 1 || (u.type === 'sub' && (u.dived || !canSeeUnit(s, view.vis, view.team, u)))) return false;
    return u.hp > 10;
  });
}

/** sub_0805C290: the target unit's tile for a silo, or null (AW1 has no silos and draws nothing). */
export function siloTarget(a: Actor): number | null {
  if (a.t.game !== 'aw2') return null;
  const value = PICKERS[a.rng.below(3)]!;
  const { s } = a.t;
  let best = 0;
  let target: number | null = null;
  for (const centre of s.units) {
    if (!isEnemy(a.t, centre.owner)) continue;
    let score = 0;
    for (const u of blastUnits(a, centre.x, centre.y)) score += isEnemy(a.t, u.owner) ? value(a, u) : -value(a, u);
    if (score > best) {
      best = score;
      target = tileIndex(s, centre.x, centre.y);
    }
  }
  return target;
}
