import { captureAmount, sameTeam, shownHp, unitStats, type TerrainId, type Unit } from '@awm/engine';
import { firstOf, newActor, takeable, tileOf, visibleEnemies, type Actor, type Outcome, type Plan, type Turn } from './context.js';
import { openSides, pickDirectAttack, planAttack, teammateOutdamages } from './attack.js';
import { attackFrom, perform } from './perform.js';
import { fillOverTurns } from './range.js';
import { attackScore, captureEndsNextTurn, HEAVY_HIT } from './score.js';
import { service } from './service.js';
import { headFor, searchMove } from './targets.js';
import { buildThreat } from './threat.js';
import { findAttackTile, moveTowardTile, occupant, reachable, reachCost, retreatToRepair } from './tiles.js';
import { waitInPlace } from './units.js';

/**
 * Infantry and Mech (ai_foot.c): take what can be taken, shoot whoever is
 * about to take ours, merge into capturers, then walk to the nearest
 * property. Silos (Strike_FindBestSite) and transports come with step 2c, so
 * silos are not sites here.
 */

/** Unit_CapturePoints: what one capture takes off the property. */
const capturePoints = (a: Actor, u: Unit = a.u) => captureAmount(a.t.s, u.owner, shownHp(u.hp));

/** Unit_CaptureTurnsLeft: turns to finish the capture from where it stands. */
function captureTurnsLeft(a: Actor): number {
  const points = capturePoints(a);
  if (points <= 0) return 20;
  return Math.ceil(Math.max(0, a.t.rules.general.capturePoints - a.u.capture) / points);
}

/** AiFoot_PickCaptureTarget's bonus by kind of property. */
const SITE_BONUS: Partial<Record<TerrainId, number>> = { hq: 25, base: 20, airport: 10, port: 5, comTower: 5 };

/** Terrain_IsHqBaseAirportPortOrTower. */
const MAJOR: readonly TerrainId[] = ['hq', 'base', 'airport', 'port', 'comTower'];

const claim = (a: Actor, idx: number) => a.t.claims[idx]!++;

function capture(a: Actor, idx: number): Plan {
  if (captureTurnsLeft(a) >= 2) claim(a, idx);
  return { dest: idx, then: { type: 'capture' } };
}

/**
 * AiFoot_PickCaptureTarget: a property in reach, the farthest walk plus the
 * kind's bonus (higher wins); ties to the safer tile, then the unit's draw
 * keeps the earlier or takes the later. A unit that needs 5 turns or more
 * starts no capture.
 */
function pickCaptureTarget(a: Actor): Outcome {
  if (!a.st.captures || captureTurnsLeft(a) >= 5) return null;
  let best = -1;
  let bestScore = -1;
  let bestThreat = 0x7fff;
  for (const idx of reachable(a)) {
    if (occupant(a, idx) || !takeable(a.t, idx)) continue;
    const score = reachCost(a, idx) + (SITE_BONUS[a.t.s.tiles[idx]!.terrain] ?? 0);
    if (bestScore > score) continue;
    const threat = a.threat.max[idx]! + a.threat.sum[idx]!;
    if (score === bestScore && (bestThreat < threat || (bestThreat === threat && a.roll < 50))) continue;
    best = idx;
    bestScore = score;
    bestThreat = threat;
  }
  return best < 0 ? null : capture(a, best);
}

/** AiFoot_KeepCapturing: go on with the capture under way. */
function keepCapturing(a: Actor): Outcome {
  return a.st.captures && a.u.capture > 0 ? capture(a, tileOf(a)) : null;
}

/** AiFoot_AttackCapturingUnit: an enemy soldier finishing the capture of our (or a neutral) HQ, base or airport; first found. */
function attackCapturingUnit(a: Actor): Outcome {
  const { s } = a.t;
  for (const e of visibleEnemies(a.t).sort((x, y) => x.y * s.width + x.x - (y.y * s.width + y.x))) {
    const at = e.y * s.width + e.x;
    const tile = s.tiles[at]!;
    const ours = tile.owner === null || sameTeam(s, tile.owner, a.t.me);
    if (!ours || !['hq', 'base', 'airport'].includes(tile.terrain)) continue;
    if (unitStats(a.t.rules, e.type).unitClass !== 'foot' || !captureEndsNextTurn(a.t, e)) continue;
    const pos = findAttackTile(a, at);
    if (pos >= 0) return attackFrom(pos, e);
  }
  return null;
}

/** Whether a foot soldier picks a fight with this target at all (AiFoot_PickAttackTarget's filters). */
function worthAttacking(a: Actor, e: Unit): boolean {
  const st = unitStats(a.t.rules, e.type);
  if (st.unitClass !== 'foot') {
    if (st.minRange > 1) return true;
    return a.u.type === 'mech' && a.u.ammo > 0;
  }
  if (captureEndsNextTurn(a.t, e)) return true;
  return e.hp > 30 && (e.capture > 0 || e.hp > 60) && capturePoints(a) < 12;
}

/** AiFoot_PickAttackTarget: the best fight a foot soldier picks (later wins ties); leaves a last side to a stronger teammate. */
function pickAttackTarget(a: Actor): Outcome {
  const { s } = a.t;
  let best: [number, Unit] | null = null;
  let bestScore = 0;
  for (const e of visibleEnemies(a.t).sort((x, y) => x.y * s.width + x.x - (y.y * s.width + y.x))) {
    if (!worthAttacking(a, e)) continue;
    const at = e.y * s.width + e.x;
    const pos = findAttackTile(a, at);
    if (pos < 0) continue;
    const score = attackScore(a, pos, e);
    if (!score || score < bestScore) continue;
    if (a.u.type === 'infantry' && unitStats(a.t.rules, e.type).unitClass !== 'foot') {
      // The estimate's battle: a chip on a vehicle is not worth an infantry's turn.
      const sim = a.sim;
      if (sim && sim.defLost < e.hp && sim.defLost < 15) continue;
    }
    if (teammateOutdamages(a, e) && openSides(a, at).length < 2) continue;
    best = [pos, e];
    bestScore = score;
  }
  return best ? attackFrom(best[0], best[1]) : null;
}

/**
 * AiFoot_JoinCapturingUnit (loose: AiFoot_JoinCapturingUnitLoose): merge
 * into an own capturing twin when the HP add up. First found.
 */
function joinCapturingUnit(a: Actor, loose: boolean): Outcome {
  const { s } = a.t;
  const o = shownHp(a.u.hp);
  for (const idx of reachable(a)) {
    const u = occupant(a, idx);
    if (!u || u.owner !== a.t.me || u.type !== a.u.type || u.capture === 0 || shownHp(u.hp) === 10) continue;
    const t = shownHp(u.hp);
    const ok = loose ? !(t >= 7 && o >= 7) && t + o <= 15 : (MAJOR.includes(s.tiles[idx]!.terrain) && t + o <= 15) || (o < 7 && t + o <= 12) || t + o <= 10;
    if (ok) return perform(a, idx, { type: 'join' });
  }
  return null;
}

/**
 * AiFoot_HeadForCaptureSite's choice: the property fewest turns away (the
 * big ones count half a turn less), the longer walk on ties, later on full
 * ties; claimed sites are left to others unless `allowClaimed`. The score is
 * twice the turns, less one for a big one.
 */
export function captureSiteFor(a: Actor, allowClaimed: boolean): { idx: number; score: number } | null {
  const { s } = a.t;
  const map = fillOverTurns(a.t, a.u, a.usable, searchMove(a));
  let best: number | null = null;
  let bestScore = 0x7fff;
  let bestRange = -1;
  for (let idx = 0; idx < map.turns.length; idx++) {
    if (map.turns[idx]! < 0 || !takeable(a.t, idx) || (!allowClaimed && a.t.claims[idx]! !== 0)) continue;
    const score = 2 * map.turns[idx]! - (MAJOR.includes(s.tiles[idx]!.terrain) ? 1 : 0);
    if (score > bestScore || (score === bestScore && bestRange > map.cost[idx]!)) continue;
    best = idx;
    bestScore = score;
    bestRange = map.cost[idx]!;
  }
  return best === null ? null : { idx: best, score: bestScore };
}

/** AiFoot_HeadForCaptureSite: claim the site (healthy units only) and walk toward it. */
function headForCaptureSite(a: Actor): Outcome {
  const site = captureSiteFor(a, a.step.attackDone);
  if (site === null) return null;
  if (a.u.hp >= 61) claim(a, site.idx);
  return moveTowardTile(a, site.idx);
}

/**
 * MapUnit.transportWanted as AiFoot_HeadForCaptureSite leaves it, for the
 * purchases: 1 (an APC) when the site to take is more than two turns away,
 * 2 (a T-Copter or a boat) when there is none; hurt soldiers ask for
 * nothing. The original keeps it from the soldier's move; without memory it
 * is worked out again.
 */
export function footTransportWish(t: Turn, u: Unit): number {
  if (u.carriedBy !== null || u.hp < 61) return 0;
  const site = captureSiteFor(newActor(t, u), true);
  if (!site) return 2;
  return site.score >> 1 > 2 ? 1 : 0;
}

/**
 * Endless Wars addition: on a map with no property this army could ever
 * take (AW1's training maps), Dual Strike's soldiers would wait forever, as
 * its own maps always have some; there they walk at the nearest enemy they
 * hurt, the step of the direct units' order 0 (AiUnit_MoveToEnemyTarget).
 */
function nothingToTake(t: Turn): boolean {
  return !t.s.tiles.some((_, i) => takeable(t, i));
}

const build = (a: Actor) => () => (buildThreat(a), null);
const tryAttackBeforeRepair = (a: Actor) => pickDirectAttack(a, HEAVY_HIT);
const strongCapturer = (a: Actor) => () => (capturePoints(a) >= 20 ? pickCaptureTarget(a) : null);

/** Steps 1-7, shared by AiFoot_MoveAndCapture and AiFoot_MoveAndAttack. */
function captureSteps(a: Actor): (() => Outcome)[] {
  return [
    build(a),
    strongCapturer(a),
    () => attackCapturingUnit(a),
    () => pickAttackTarget(a),
    () => (a.u.hp <= 60 ? joinCapturingUnit(a, false) : null),
    () => service(a, tryAttackBeforeRepair),
    () => pickCaptureTarget(a),
    () => (a.u.hp > 60 ? joinCapturingUnit(a, false) : null),
  ];
}

/** AiFoot_ContinueCapture (phase 3): soldiers already capturing. */
export function continueCapture(a: Actor): Outcome {
  return firstOf([build(a), strongCapturer(a), () => attackCapturingUnit(a), () => keepCapturing(a)]);
}

/** AiFoot_MoveAndCapture (phase 9): captures and fights only; the rest waits for the later phases. */
export function moveAndCapture(a: Actor): Outcome {
  return firstOf(captureSteps(a));
}

/** AiFoot_MoveAndAttack (phases 13, 24). */
export function moveAndAttack(a: Actor): Outcome {
  return firstOf([
    ...captureSteps(a),
    () => planAttack(a),
    () => joinCapturingUnit(a, true),
    () => (a.u.hp <= 60 ? retreatToRepair(a) : null),
    () => headForCaptureSite(a),
    () => {
      a.step.attackDone = true;
      return headForCaptureSite(a);
    },
    () => (nothingToTake(a.t) ? headFor(a, 'enemy') : null),
    () => waitInPlace(a),
  ]);
}
