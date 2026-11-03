import { sameTeam, unitStats, type Unit } from '@awm/engine';
import { strayPick } from '../level-options.js';
import { canRepairAt, tileOf, visibleEnemies, type Actor, type Outcome } from './context.js';
import { pickAdjacentObject, pickIndirectObject, pickObjectAttack } from './objects.js';
import { attackFrom, bestIndirectTarget, enemyAt, perform } from './perform.js';
import { fillMoves, manhattan, neighbours } from './range.js';
import { attackScore, bestBaseDamage, bestDamage, COST_VALUE, HEAVY_HIT, NO_CHIP, TANK_VALUE } from './score.js';
import { findAttackTile, moveToSafestTile, occupant, reachCost } from './tiles.js';

/**
 * Attack choice (ai_unit_move.c): a direct unit scores every enemy it can
 * reach a side of and strikes the best (the later tile on ties); an
 * indirect unit fires from where it stands. Pickers return null when
 * nothing is worth it.
 */

const unarmed = (a: Actor, u: Unit) => unitStats(a.t.rules, u.type).maxRange === 0;

/**
 * AiTile_HasStrongAllyInReach: a healthy own direct unit (no foot soldier,
 * no Recon) that could reach `pos` too and hurt the target: a dangerous
 * stand tile is then fine.
 */
function strongAllyInReach(a: Actor, pos: number, target: Unit): boolean {
  const { s, rules } = a.t;
  const reach = fillMoves(a.t, { ...a.u, x: pos % s.width, y: Math.floor(pos / s.width) }, pos, a.usable, false);
  return s.units.some((o) => {
    if (o.id === a.u.id || o.carriedBy !== null || !sameTeam(s, o.owner, a.t.me)) return false;
    const at = o.y * s.width + o.x;
    const st = unitStats(rules, o.type);
    if (reach[at]! < 0 || st.minRange !== 1 || st.unitClass === 'foot' || o.type === 'recon' || o.hp < 60) return false;
    if (bestBaseDamage(rules, o.type, target) <= 0) return false;
    return !o.done || a.threat.sum[at]! >= a.prof.sumLimit;
  });
}

/**
 * AiUnit_TeammateOutdamages: our hit leaves the target standing with less
 * than 30 HP lost, and a stronger own direct unit within 4 tiles has yet to
 * act (it should take the side). Reads the battle of the estimate just made
 * against that target.
 */
export function teammateOutdamages(a: Actor, target: Unit): boolean {
  const { s, rules } = a.t;
  if (a.st.unitClass === 'plane' || a.st.unitClass === 'copter') return false;
  const sim = a.sim;
  if (!sim || sim.defLost >= target.hp || sim.defLost >= 30) return false;
  const ours = a.u.hp * bestDamage(a.t, a.u, target) + 2000;
  const at = target.y * s.width + target.x;
  return s.units.some((o) => {
    if (o.id === a.u.id || o.done || o.carriedBy !== null || o.capture > 0 || !sameTeam(s, o.owner, a.t.me)) return false;
    const st = unitStats(rules, o.type);
    if (st.minRange !== 1 || st.unitClass === 'plane' || st.unitClass === 'copter') return false;
    return manhattan(a.t, at, o.y * s.width + o.x) <= 4 && o.hp * bestDamage(a.t, o, target) > ours;
  });
}

/** The target's sides the actor could stand on and no unit that already acted holds. */
export function openSides(a: Actor, target: number): number[] {
  return neighbours(a.t, target).filter((n) => reachCost(a, n) >= 0 && !occupant(a, n)?.done);
}

/** AiUnit_CruiserCanReachSub: a visible enemy sub within a turn and a tile. */
function cruiserHunts(a: Actor): boolean {
  if (a.u.type !== 'cruiser') return false;
  const own = tileOf(a);
  return visibleEnemies(a.t).some((e) => e.type === 'sub' && manhattan(a.t, own, e.y * a.t.s.width + e.x) <= a.usable + 1);
}

/** AiUnit_PickDirectAttack (with HEAVY_HIT: AiUnit_TryAttackBeforeRepair). */
export function pickDirectAttack(a: Actor, extra = 0): Outcome {
  const { s } = a.t;
  const flags = extra | (cruiserHunts(a) ? NO_CHIP : 0);
  const own = tileOf(a);
  let best: [number, Unit] | null = null;
  let bestScore = 0;
  let holdsLastSide = false;
  const worth: [number, Unit][] = [];
  const enemies = visibleEnemies(a.t).sort((x, y) => x.y * s.width + x.x - (y.y * s.width + y.x));
  for (const e of enemies) {
    const at = e.y * s.width + e.x;
    const pos = findAttackTile(a, at);
    if (pos < 0) continue;
    const exposed = a.threat.sum[pos]! >= a.prof.sumLimit || (a.threat.max[pos]! >= a.prof.maxLimit && unarmed(a, e) && !e.cargo.length);
    const rating = attackScore(a, pos, e, flags | (exposed && !strongAllyInReach(a, pos, e) ? COST_VALUE : 0));
    if (rating && a.t.options.stray) worth.push([pos, e]);
    if (!rating || rating < bestScore) continue;
    if (teammateOutdamages(a, e)) {
      const sides = openSides(a, at);
      if (sides.length <= 1) {
        if (sides.includes(own)) holdsLastSide = true;
        continue;
      }
    }
    best = [pos, e];
    bestScore = rating;
  }
  if (best) {
    const [pos, e] = strayPick(a.t.options, a.rng, worth, best);
    return attackFrom(pos, e);
  }
  const object = pickObjectAttack(a);
  if (object) return object;
  return holdsLastSide ? moveToSafestTile(a) : null;
}

/**
 * Ai_PlanIndirectAttack's flags: on an own base a healthy unit only fires at
 * a Tank's worth (it should leave the base to production), on a factory or
 * when hurt away from repairs only a heavy hit; a unit holding its position
 * (order 7) skips these checks.
 */
function indirectFlags(a: Actor, own: number): number {
  const { s } = a.t;
  const tile = s.tiles[own]!;
  const ownTeam = tile.owner !== null && sameTeam(s, tile.owner, a.t.me);
  if (a.order === 7) return 0;
  if (tile.terrain === 'base' && ownTeam && a.u.hp > 80) return TANK_VALUE;
  if ((ownTeam && ['base', 'airport', 'port'].includes(tile.terrain)) || (a.st.unitClass !== 'navy' && a.u.hp <= 70 && !canRepairAt(a.t, a.u, own))) return HEAVY_HIT;
  return 0;
}

/** Ai_PlanIndirectAttack: fire from the current tile. */
function planIndirectAttack(a: Actor): Outcome {
  const own = tileOf(a);
  const target = bestIndirectTarget(a, indirectFlags(a, own), false);
  return target ? perform(a, own, { type: 'attack', x: target.x, y: target.y }) : pickIndirectObject(a);
}

/**
 * AiUnit_AttackAdjacent (fog, order 7): the best hit on a neighbour from the
 * unit's own tile, the later one on ties, with no danger or "last side"
 * check; else the object or seam next to it with the least HP.
 */
export function attackAdjacent(a: Actor): Outcome {
  const own = tileOf(a);
  let best: Unit | null = null;
  let bestScore = 0;
  for (const n of neighbours(a.t, own)) {
    const e = enemyAt(a, n);
    if (!e) continue;
    const rating = attackScore(a, own, e);
    if (!rating || rating < bestScore) continue;
    best = e;
    bestScore = rating;
  }
  return best ? attackFrom(own, best) : pickAdjacentObject(a);
}

/** AiUnit_PlanAttack: by the unit's kind of attack. */
export function planAttack(a: Actor): Outcome {
  if (a.st.maxRange === 0) return null;
  return a.st.minRange > 1 ? planIndirectAttack(a) : pickDirectAttack(a);
}
