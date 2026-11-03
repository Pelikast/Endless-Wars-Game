import { attackRange, movePoints, reachableTiles, shownHp, tileMoveCost, unitStats, type Then, type Unit } from '@awm/engine';
import { strayPick } from '../level-options.js';
import { movedTo, visibleUnitAt } from '../options.js';
import { canRepairAt, isEnemy, STAY, takeable, tileOf, visibleEnemies, type Actor, type Outcome } from './context.js';
import { isGround } from './kinds.js';
import { manhattan, neighbours } from './range.js';
import { attackScore, bestBaseDamage, SAFE } from './score.js';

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
  const worth: Unit[] = [];
  for (let y = a.u.y - maxR; y <= a.u.y + maxR; y++) {
    for (let x = a.u.x - maxR; x <= a.u.x + maxR; x++) {
      const d = Math.abs(x - a.u.x) + Math.abs(y - a.u.y);
      if (x < 0 || y < 0 || x >= s.width || y >= s.height || d < minR || d > maxR) continue;
      const e = enemyAt(a, y * s.width + x);
      if (!e) continue;
      const score = attackScore(a, tileOf(a), e, flags);
      if (score && a.t.options.stray) worth.push(e);
      if (score > bestScore || (!strict && score && score === bestScore)) {
        best = e;
        bestScore = score;
      }
    }
  }
  return best && strayPick(a.t.options, a.rng, worth, best);
}

/** Tile_HasUnitToSupply (with `repair`: Tile_HasUnitToRepair): an own unit there short of ammo or fuel, or under 10 shown HP. */
function needsSupply(a: Actor, idx: number, repair: boolean): Unit | null {
  const { s, rules } = a.t;
  const o = visibleUnitAt(s, a.t.view, idx % s.width, Math.floor(idx / s.width), a.u.id);
  if (!o || o.owner !== a.t.me || o.type === 'oozium') return null;
  const st = unitStats(rules, o.type);
  return o.ammo < st.ammo || o.fuel < st.fuel || (repair && shownHp(o.hp) < 10) ? o : null;
}

/**
 * Enemies within `range` that could hurt a Sub or Stealth on `dest` next
 * turn (10 % or more): indirect ones by their range (one more for ships
 * against a Sub, for all against a Stealth), direct ones by their move, land
 * units against a Sub only if their walk really gets next to it.
 */
function hunters(a: Actor, dest: number, range: number): number {
  const { s, rules } = a.t;
  const sub = a.u.type === 'sub';
  let n = 0;
  for (const e of visibleEnemies(a.t)) {
    const d = manhattan(a.t, dest, e.y * s.width + e.x);
    if (d < 1 || d > range) continue;
    const reach = attackRange(s, rules, e)[1];
    if (reach > 1) {
      if (reach + (!sub || unitStats(rules, e.type).unitClass === 'navy' ? 1 : 0) < d) continue;
    } else {
      if (movePoints(s, rules, e) + 1 < d) continue;
      if (sub && isGround(rules, e.type)) {
        const walk = reachableTiles(s, rules, e);
        if (!walk.has(dest) && !neighbours(a.t, dest).some((m) => walk.has(m))) continue;
      }
    }
    if (bestBaseDamage(rules, e.type, { type: a.u.type, dived: false }) >= 10) n++;
  }
  return n;
}

/** Cruiser and Carrier: drop each cargo with full fuel on a free, passable, quiet neighbour (threats adding up to 40 at most), the second on another side. */
function unloadAround(a: Actor, dest: number): Then | null {
  const { s, rules } = a.t;
  const cargo = a.u.cargo.map((id) => s.units.find((u) => u.id === id)).filter((u): u is Unit => !!u);
  const drops: { unit: number; x: number; y: number }[] = [];
  for (const c of cargo) {
    if (c.fuel !== unitStats(rules, c.type).fuel) break;
    const side = neighbours(a.t, dest).find((n) => {
      const x = n % s.width;
      const y = Math.floor(n / s.width);
      return !drops.some((d) => d.x === x && d.y === y) && tileMoveCost(s, rules, { ...c, x, y }, x, y) > 0 && !visibleUnitAt(s, a.t.view, x, y, a.u.id) && a.threat.max[n]! + a.threat.sum[n]! <= 40;
    });
    if (side === undefined) break;
    drops.push({ unit: c.id, x: side % s.width, y: Math.floor(side / s.width) });
  }
  return drops.length ? { type: 'unload', drops } : null;
}

/**
 * AiUnit_UpgradeWaitAction: what a wait becomes for the unit's type. A foot
 * soldier on a property takes it; a Sub or Stealth hides on a repair tile or
 * when an enemy could hunt it, and shows itself when none could; a moved APC
 * supplies, a moved Black Boat repairs the neighbour with the least fuel;
 * a Cruiser or Carrier drops its refuelled aircraft.
 */
function upgradeWait(a: Actor, dest: number): Then | null {
  const own = tileOf(a);
  switch (a.u.type) {
    case 'infantry':
    case 'mech':
      return takeable(a.t, dest) ? { type: 'capture' } : null;
    case 'sub':
    case 'stealth': {
      if (canRepairAt(a.t, a.u, dest)) return a.u.dived ? null : { type: 'dive' };
      const n = hunters(a, dest, a.u.type === 'sub' ? 8 : 10);
      if (n !== 0 && !a.u.dived) return { type: 'dive' };
      return n === 0 && a.u.dived ? { type: 'surface' } : null;
    }
    case 'apc':
      return dest !== own && neighbours(a.t, dest).some((n) => needsSupply(a, n, false)) ? { type: 'supply' } : null;
    case 'blackBoat': {
      if (dest === own) return null;
      let best: Unit | null = null;
      for (const n of neighbours(a.t, dest)) {
        const o = needsSupply(a, n, true);
        if (o && (!best || o.fuel < best.fuel)) best = o;
      }
      return best ? { type: 'repair', x: best.x, y: best.y } : null;
    }
    case 'cruiser':
    case 'carrier':
      return a.u.cargo.length ? unloadAround(a, dest) : null;
    default:
      return null;
  }
}

/** AiUnit_PerformAction(dest, then): adjusts a wait (AiUnit_AdjustAction), then records it (or stays). */
export function perform(a: Actor, dest: number, then: Then): Outcome {
  let next = then;
  const own = tileOf(a);
  if (next.type === 'wait' && !a.step.noAdjust) {
    const target = a.st.minRange === 1 ? bestAdjacentTarget(a, dest) : dest === own && a.st.minRange > 1 ? bestIndirectTarget(a, SAFE, true) : null;
    if (target) next = { type: 'attack', x: target.x, y: target.y };
    if (next.type === 'wait') next = upgradeWait(a, dest) ?? next;
  }
  if (next.type === 'wait' && dest === own) {
    a.t.stayed.add(a.u.id);
    return STAY;
  }
  return { dest, then: next };
}
