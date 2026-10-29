import { unitStats } from '@awm/engine';
import { clearThreat, firstOf, STAY, tileOf, visibleEnemies, type Actor, type Outcome } from './context.js';
import { pickDirectAttack, planAttack } from './attack.js';
import { fillMoves, manhattan } from './range.js';
import { HEAVY_HIT } from './score.js';
import { REPAIR, service, serviceWanted } from './service.js';
import { enemyHasHq, headFor, orderSite, searchMove } from './targets.js';
import { buildThreat } from './threat.js';
import { moveToSafestTile, moveTowardTile, retreatToRepair } from './tiles.js';

/**
 * The routines of direct and indirect units by standing order
 * (ai_unit_act.c, AiUnit_ActByOrder and its indirect and fog variants). Each
 * is a priority list: the first step that decides wins. The steps for sea
 * transports, map objects and two-map battles come with step 2c.
 */

type Step = () => Outcome;

/** Steps with no decision of their own. */
const build = (a: Actor): Step => () => (buildThreat(a), null);
const clear = (a: Actor): Step => () => (clearThreat(a), null);
const tryAttackBeforeRepair = (a: Actor) => (a.st.minRange === 1 && a.st.maxRange > 0 ? pickDirectAttack(a, HEAVY_HIT) : null);
const serve = (a: Actor): Step => () => service(a, tryAttackBeforeRepair);
const seekSupply = (a: Actor): Step => () => service(a, tryAttackBeforeRepair, true);

/** AiUnit_RetreatTowardSite: hurt, onto a repair tile leaning toward the order's site. */
const retreat = (a: Actor): Step => () => retreatToRepair(a, orderSite(a));

/** AiUnit_WaitInPlace: a repair tile in reach, else the safest tile, else stay. */
export function waitInPlace(a: Actor): Outcome {
  a.step.ignoreTerrain = true;
  const o = retreatToRepair(a) ?? moveToSafestTile(a);
  if (o) return o;
  a.t.stayed.add(a.u.id);
  return STAY;
}

/**
 * AiTransport_PickFootUnit for an escort (order 4): the own foot soldier
 * cheapest to reach, one escort each; soldiers with no enemy within 5 tiles
 * count as far away. Later soldier on ties.
 */
function escortFootUnit(a: Actor): Outcome {
  const { t } = a;
  const { s, rules } = t;
  const cost = fillMoves(t, a.u, tileOf(a), searchMove(a), false);
  const enemies = visibleEnemies(t);
  let best: number | null = null;
  let bestScore = Infinity;
  let bestId = -1;
  for (const u of s.units) {
    if (u.owner !== t.me || u.carriedBy !== null || unitStats(rules, u.type).unitClass !== 'foot' || t.escorted.has(u.id)) continue;
    const at = u.y * s.width + u.x;
    if (cost[at]! < 0) continue;
    const lonely = !enemies.some((e) => manhattan(t, at, e.y * s.width + e.x) <= 5);
    const score = cost[at]! + (lonely ? 512 : 0);
    if (score <= bestScore) {
      best = at;
      bestScore = score;
      bestId = u.id;
    }
  }
  if (best === null) return null;
  t.escorted.add(bestId);
  return moveTowardTile(a, best);
}

/** The steps after the attack for each order (orders 7-10 come only from mission scripts the three games do not give). */
function orderSteps(a: Actor, attackStep: Step): Step[] {
  const go = (kind: Parameters<typeof headFor>[1]): Step => () => headFor(a, kind);
  const wait: Step = () => waitInPlace(a);
  const head = [build(a), serve(a), attackStep, retreat(a)];
  switch (a.order) {
    case 1:
      return [clear(a), seekSupply(a), attackStep, go('enemy'), go('enemyProperty'), go('enemyHq'), wait];
    case 2:
      if (enemyHasHq(a.t)) return [...head, go('enemyHq'), go('enemyProperty'), go('enemy'), wait];
      break;
    case 3:
      return [...head, go('captureSite'), go('enemyProperty'), go('enemy'), wait];
    case 4:
      return [...head, () => escortFootUnit(a), go('enemy'), go('enemyProperty'), wait];
    case 5:
      return [...head, go('ownProperty'), go('enemy'), go('enemyProperty'), wait];
    case 6:
      if (a.t.s.tiles.some((tile) => tile.terrain === 'hq' && tile.owner === a.t.me)) return [...head, go('ownHq'), wait];
      return [...head, go('ownProperty'), go('enemy'), go('enemyProperty'), wait];
  }
  return [...head, go('enemy'), go('enemyProperty'), go('enemyHq'), wait];
}

/** AiUnit_ActByOrder: a direct unit's turn. */
export function actByOrder(a: Actor): Outcome {
  return firstOf(orderSteps(a, () => planAttack(a)));
}

/** AiUnit_ActByOrderFog (fog, first direct phase): attack only. */
export function actByOrderFog(a: Actor): Outcome {
  if (serviceWanted(a) === REPAIR) a.step.noAdjust = true;
  return firstOf([build(a), serve(a), () => planAttack(a)]);
}

/** AiUnit_ActByOrderGroup: an indirect unit fires from where it stands. */
export function fireInPlace(a: Actor): Outcome {
  a.step.noAdjust = serviceWanted(a) !== REPAIR;
  if (a.order === 1) return firstOf([clear(a), () => planAttack(a)]);
  return firstOf([build(a), serve(a), () => planAttack(a)]);
}

/** AiIndirect_MoveByOrder: the indirect unit's move; it fires on the way only in fog or rain. */
export function moveIndirect(a: Actor): Outcome {
  return firstOf(orderSteps(a, () => (a.t.fog ? planAttack(a) : null)));
}
