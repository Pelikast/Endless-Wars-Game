import { unitCost, unitStats, type Unit } from '@awm/engine';
import { STAY, tileOf, visibleEnemies, type Actor, type Outcome } from './context.js';
import { attackKind } from './kinds.js';
import { perform } from './perform.js';
import { fillMoves, manhattan, neighbours, ringAround, WHOLE_MAP } from './range.js';
import { buildBombThreat, buildThreat } from './threat.js';
import { moveTowardTile, occupant, reachable, reachCost } from './tiles.js';

/**
 * The units with routines of their own (ai_special_units.c): Black Bombs
 * blow up where the enemy HP outweighs their own, or fly at the enemy;
 * Ooziums crawl at the nearest enemy and swallow it.
 */

const valuePerHp = (a: Actor, type: Unit['type']) => Math.floor(unitCost(a.t.s, a.t.rules, a.t.me, type) / 10);

/** AiBlackBomb_ScoreExplosionAt: the HP value the blast takes off armed units 1-3 tiles away (ours count against). */
function blastScore(a: Actor, at: number): number {
  const { s, rules } = a.t;
  let total = 0;
  for (const u of s.units) {
    if (u.carriedBy !== null || u.id === a.u.id || u.type === 'oozium' || u.type === 'blackBomb') continue;
    const d = manhattan(a.t, at, u.y * s.width + u.x);
    if (d < 1 || d > 3 || attackKind(rules, u.type) === 'none' || u.hp <= 10 || !occupant(a, u.y * s.width + u.x)) continue;
    const value = valuePerHp(a, u.type) * (u.hp > 50 ? 50 : u.hp - 1);
    total += s.players[u.owner]!.team === s.players[a.u.owner]!.team ? -value : value;
  }
  return total;
}

/**
 * AiBlackBomb_ChooseExplosionTile (phases 4, 29): the free tile in reach
 * whose blast is worth at least half the bomb (anything with under 10 fuel
 * left); the later tile on ties.
 */
export function explodeBlackBomb(a: Actor): Outcome {
  let best = -1;
  let bestScore = a.u.fuel < 10 ? 1 : Math.floor((valuePerHp(a, 'blackBomb') * a.u.hp) / 2);
  for (const idx of reachable(a)) {
    if (occupant(a, idx)) continue;
    const score = blastScore(a, idx);
    if (score < bestScore) continue;
    best = idx;
    bestScore = score;
  }
  return best < 0 ? null : { dest: best, then: { type: 'explode' } };
}

/**
 * AiBlackBomb_MoveTowardEnemy (phases 25 for Eagle, 30): toward the nearest
 * enemy out of this turn's blast reach that is healthy and worth a quarter
 * of a bomb per HP, else toward the nearest enemy.
 */
export function moveBlackBomb(a: Actor): Outcome {
  buildBombThreat(a);
  const { s } = a.t;
  const own = tileOf(a);
  const reach = new Set(reachable(a));
  let front = [...reach];
  for (let ring = 0; ring < 3; ring++) {
    const next = [...ringAround(a.t, front)];
    for (const i of next) reach.add(i);
    front = [...reach];
  }
  let nearest: [number, number] | null = null;
  let valuable: [number, number] | null = null;
  for (const e of visibleEnemies(a.t).sort((x, y) => x.owner - y.owner)) {
    const at = e.y * s.width + e.x;
    const d = manhattan(a.t, own, at);
    if (!nearest || d < nearest[1]) nearest = [at, d];
    if (reach.has(at) || e.hp < 61 || valuePerHp(a, e.type) < valuePerHp(a, 'blackBomb') >> 2) continue;
    if (!valuable || d < valuable[1]) valuable = [at, d];
  }
  const target = valuable ?? nearest;
  return target ? moveTowardTile(a, target[0]) : null;
}

/** The Oozium's positional tie-break by its roll quartile: true keeps the incumbent (bx, by) over (x, y). */
function keepsIncumbent(roll: number, bx: number, by: number, x: number, y: number): boolean {
  if (roll < 25) return by < y || (by === y && bx < x);
  if (roll < 50) return bx > x || (bx === x && by < y);
  if (roll < 75) return bx < x || (bx === x && by > y);
  return by > y || (by === y && bx > x);
}

/**
 * AiOozium_MoveToTarget (phases 0, 1): the enemy cheapest to crawl to, the
 * one worth the most HP x price on ties, then the roll's corner; one step
 * toward it, onto it when next to it, else only onto a tile no enemy
 * threatens. The original compares the first equal step with an unset
 * position; here the first equal step is taken.
 */
export function actOozium(a: Actor): Outcome {
  buildThreat(a);
  const { s, rules } = a.t;
  const w = s.width;
  const own = tileOf(a);
  const crawl = fillMoves(a.t, a.u, own, WHOLE_MAP, false);
  let target = -1;
  let bestDist = 255;
  let bestValue = 0;
  for (const e of visibleEnemies(a.t).sort((x, y) => x.y * w + x.x - (y.y * w + y.x))) {
    const at = e.y * w + e.x;
    const d = crawl[at]!;
    if (d < 0 || d > bestDist) continue;
    const value = e.hp * Math.floor(unitStats(rules, e.type).cost / 10);
    if (d === bestDist && (bestValue > value || (bestValue === value && target >= 0 && keepsIncumbent(a.roll, target % w, Math.floor(target / w), e.x, e.y)))) continue;
    target = at;
    bestDist = d;
    bestValue = value;
  }
  if (target < 0) return null;
  const toTarget = fillMoves(a.t, a.u, target, WHOLE_MAP, false);
  let value = toTarget[own]!;
  let step = -1;
  for (const n of neighbours(a.t, own)) {
    const d = toTarget[n]!;
    if (d < 0 || d > value || reachCost(a, n) < 0) continue;
    const o = occupant(a, n);
    if (o ? s.players[o.owner]!.team === s.players[a.u.owner]!.team : a.threat.max[n] !== 0 || a.threat.sum[n] !== 0) continue;
    if (d === value && step >= 0 && keepsIncumbent(a.roll, step % w, Math.floor(step / w), n % w, Math.floor(n / w))) continue;
    value = d;
    step = n;
  }
  if (step < 0) return null;
  if (occupant(a, step)) return { dest: step, then: { type: 'engulf' } };
  const o = perform(a, step, { type: 'wait' });
  return o === STAY ? null : o;
}
