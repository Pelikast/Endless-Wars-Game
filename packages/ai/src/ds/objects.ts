import { attackRange, sameTeam, seamWeapon, structureAt, structureWeapon } from '@awm/engine';
import { tileOf, type Actor, type Outcome, type Turn } from './context.js';
import { perform } from './perform.js';
import { fillMoves, neighbours, ringAround, WHOLE_MAP } from './range.js';
import { firingTileFor } from './targets.js';
import { underLimits } from './threat.js';
import { canEndMoveAt, findAttackTile, moveTowardTile, occupant, reachable } from './tiles.js';

/**
 * Map objects and pipe seams as targets (ai_unit_move.c
 * AiUnit_PickDirectAttack, Ai_PlanIndirectAttack, AiUnit_HeadForObjectTarget):
 * a unit with nothing better to hit strikes the object or seam it would
 * destroy, else the weakest one, and walks toward the nearest one when it
 * has nothing else to do. Black Hole's own team leaves the structures alone
 * (Player_TeamHasNoBlackHole); seams are targets unless the map spares them
 * (AI_TARGET_FLAGS->attackTiles, func_0209dec0: the campaign maps).
 */

/** AI_TARGET_FLAGS->attackObjects: no Black Hole army on the team. */
const attacksObjects = (t: Turn) => !t.s.players.some((p) => p.team === t.view.team && p.army === 'blackHole');

/** The object or seam on a tile the actor may strike: its HP and the actor's chart value against it. */
function objectAt(a: Actor, idx: number): { hp: number; chart: number } | null {
  const { s, rules } = a.t;
  const x = idx % s.width;
  const y = Math.floor(idx / s.width);
  const st = attacksObjects(a.t) ? structureAt(s, x, y) : undefined;
  if (st) {
    if (st.owner !== null && sameTeam(s, st.owner, a.t.me)) return null;
    return { hp: st.hp, chart: structureWeapon(rules, a.u, st)?.chart ?? 0 };
  }
  const tile = s.tiles[idx]!;
  if (s.aiSparesSeams || tile.terrain !== 'pipeSeam' || !(tile.hp ?? 0) || occupant(a, idx)) return null;
  return { hp: tile.hp ?? 0, chart: seamWeapon(rules, a.u)?.chart ?? 0 };
}

/**
 * The pick among objects: worth it when it destroys the object or deals 10;
 * one the hit destroys beats one it does not, then the lower HP; the
 * original's compare, kept as written.
 */
function better(rating: number, hp: number, bestHp: number): boolean {
  if (rating >= bestHp) return rating >= hp && bestHp <= hp;
  return bestHp >= hp;
}

/** A Defense army strikes an object it does not destroy only from a tile under its danger limits. */
const tooRisky = (a: Actor, rating: number, hp: number, pos: number) => a.t.behaviour === 'defense' && rating < hp && !underLimits(a, pos);

/**
 * The direct unit's object strike (action 5 of AiUnit_PickDirectAttack),
 * taken only when no unit is worth a hit; a Defense army's vehicles keep to
 * safe tiles when the hit does not destroy it. The original's General
 * check counts the sides around the best unit target found so far, of which
 * there is none whenever this strike is taken: it never applies.
 */
export function pickObjectAttack(a: Actor): Outcome {
  let best: [number, number] | null = null;
  let bestHp = 255;
  const area = reachable(a);
  for (const idx of [...area, ...ringAround(a.t, area)].sort((x, y) => x - y)) {
    const o = objectAt(a, idx);
    if (!o || !o.chart) continue;
    const rating = Math.trunc((o.chart * a.u.hp) / 100);
    if ((rating < o.hp && rating < 10) || !better(rating, o.hp, bestHp)) continue;
    const pos = findAttackTile(a, idx);
    if (pos < 0 || (a.st.unitClass !== 'foot' && tooRisky(a, rating, o.hp, pos)) || !canEndMoveAt(a, pos)) continue;
    best = [pos, idx];
    bestHp = o.hp;
  }
  if (!best) return null;
  const w = a.t.s.width;
  return { dest: best[0], then: { type: 'attack', x: best[1] % w, y: Math.floor(best[1] / w) } };
}

/** AiUnit_AttackAdjacent's object strike: on a neighbour, from the unit's own tile, with no 10 HP floor. */
export function pickAdjacentObject(a: Actor): Outcome {
  const own = tileOf(a);
  let best = -1;
  let bestHp = 255;
  for (const idx of neighbours(a.t, own)) {
    const o = objectAt(a, idx);
    if (!o || !o.chart || !better(Math.trunc((o.chart * a.u.hp) / 100), o.hp, bestHp)) continue;
    best = idx;
    bestHp = o.hp;
  }
  const w = a.t.s.width;
  return best < 0 ? null : { dest: own, then: { type: 'attack', x: best % w, y: Math.floor(best / w) } };
}

/** Ai_PlanIndirectAttack's object strike from the unit's own tile (a Defense army's only from a safe one when it does not destroy it). */
export function pickIndirectObject(a: Actor): Outcome {
  const { s, rules } = a.t;
  const [minR, maxR] = attackRange(s, rules, a.u);
  const own = tileOf(a);
  let best = -1;
  let bestHp = 255;
  for (let idx = 0; idx < s.tiles.length; idx++) {
    const d = Math.abs((idx % s.width) - a.u.x) + Math.abs(Math.floor(idx / s.width) - a.u.y);
    if (d < minR || d > maxR) continue;
    const o = objectAt(a, idx);
    if (!o || !o.chart) continue;
    const rating = Math.trunc((o.chart * a.u.hp) / 100);
    if ((rating < o.hp && rating < 10) || !better(rating, o.hp, bestHp) || tooRisky(a, rating, o.hp, own) || !canEndMoveAt(a, own)) continue;
    best = idx;
    bestHp = o.hp;
  }
  return best < 0 ? null : perform(a, own, { type: 'attack', x: best % s.width, y: Math.floor(best / s.width) });
}

/**
 * AiUnit_HeadForObjectTarget: a unit that deals 10 or more to objects walks
 * toward the object or seam with the cheapest side to reach (its firing tile
 * for an indirect unit).
 */
export function headForObjectTarget(a: Actor): Outcome {
  const { t } = a;
  const map = fillMoves(t, a.u, tileOf(a), WHOLE_MAP, true);
  const reached: number[] = [];
  map.forEach((c, i) => c >= 0 && reached.push(i));
  const area = [...reached, ...ringAround(t, reached)].sort((x, y) => x - y);
  let best = -1;
  let bestScore = 0x7fff;
  for (const idx of area) {
    const o = objectAt(a, idx);
    if (!o || o.chart < 10) continue;
    const sides = neighbours(t, idx).map((n) => map[n]!).filter((c) => c >= 0);
    const score = sides.length ? Math.min(...sides) : 0x7fff;
    if (score >= bestScore) continue;
    best = idx;
    bestScore = score;
  }
  if (best < 0) return null;
  const stand = firingTileFor(a, best);
  return stand === null ? null : moveTowardTile(a, stand);
}
