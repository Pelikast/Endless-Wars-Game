import { isProperty, movePoints, playerAt, tileMoveCost, type TerrainId, type Unit } from '@awm/engine';
import { visibleUnitAt } from '../options.js';
import { firstOf, newActor, tileOf, visibleEnemies, type Actor, type Outcome, type Turn } from './context.js';
import { captureTarget, claimsLandmass } from './board.js';
import { captureSiteFor, wishOf } from './capture.js';
import { isFootType, phantom } from './kinds.js';
import { perform } from './perform.js';
import { fillMoves, manhattan, ringAround, WHOLE_MAP } from './range.js';
import { bestBaseDamage } from './score.js';
import { service } from './service.js';
import { seekSeaTransport } from './sea.js';
import { searchMove } from './targets.js';
import { buildThreat } from './threat.js';
import { canEndMoveAt, findAttackTile, moveTowardTile, neededByAlly, occupant, reachCost, waitInPlace } from './tiles.js';

/**
 * APCs and T-Copters (ai_unit_act.c, ai_empty_transport_go_to_foot_unit.c,
 * ai_transport_act.c, ai_unit_claims.c): soldiers that finish a capture
 * claim their next site and ask for a ride; empty transports go to the
 * soldiers that asked, or wait by a base; loaded ones carry their soldier
 * toward a site and drop it next to one.
 */

const FACTORY: readonly TerrainId[] = ['base', 'airport', 'port'];
const MAJOR_BONUS: Partial<Record<TerrainId, number>> = { hq: 100, base: 80, silo: 60, airport: 40, port: 20, comTower: 20 };
const SITE_COST: Partial<Record<TerrainId, number>> = { hq: 0, base: 2, silo: 2, airport: 3, port: 4, comTower: 4 };

const seenAt = (t: Turn, idx: number) => visibleUnitAt(t.s, t.view, idx % t.s.width, Math.floor(idx / t.s.width));

/** Ai_IsTransportStopTile: an APC or T-Copter stops where infantry can stand. */
function stopTile(t: Turn, idx: number): boolean {
  const { s, rules } = t;
  return tileMoveCost(s, rules, phantom(s.width, 'infantry', idx, t.me), idx % s.width, Math.floor(idx / s.width)) > 0;
}

/**
 * The soldiers finishing a capture this turn with 61 HP or more
 * (AiUnit_MarkFinishingCapture): the original flags the capture as it is
 * made; here, a healthy soldier that has acted on a property its army now
 * holds (a soldier that only stopped on one counts too).
 */
function finishing(t: Turn): Unit[] {
  const { s } = t;
  return s.units.filter((u) => {
    if (u.owner !== t.me || !isFootType(u.type) || !u.done || u.carriedBy !== null || u.hp < 61 || u.capture !== 0) return false;
    const tile = s.tiles[u.y * s.width + u.x]!;
    return isProperty(tile.terrain) && tile.owner === t.me;
  });
}

/**
 * AiTurn_ClaimCaptureTargets (phase 15): each soldier finishing a capture
 * claims the nearest unclaimed site in its search (later on ties); one it
 * cannot reach this turn makes it ask for an APC until phase 17.
 */
export function claimCaptureTargets(t: Turn): void {
  for (const u of finishing(t)) {
    const a = newActor(t, u);
    const walk = fillMoves(t, u, tileOf(a), searchMove(a), false);
    let best = -1;
    let bestCost = 0x7fff;
    for (let idx = 0; idx < walk.length; idx++) {
      if (walk[idx]! < 0 || !captureTarget(t, idx) || t.claims[idx] !== 0 || bestCost < walk[idx]!) continue;
      best = idx;
      bestCost = walk[idx]!;
    }
    if (best < 0) continue;
    t.claims[best]!++;
    if (bestCost <= a.usable) continue;
    t.wishes.set(u.id, 1);
    t.finishers.set(u.id, best);
  }
}

/** AiTurn_ReleaseCaptureClaims (phase 17): the claims of the soldiers still waiting for a ride are given back. */
export function releaseCaptureClaims(t: Turn): void {
  for (const site of t.finishers.values()) if (t.claims[site]! > 0) t.claims[site]!--;
  t.finishers.clear();
}

/**
 * func_020a507c / func_020a50d4 (their purpose is unclear in the
 * decompilation): the soldier has a free site to take within a double move,
 * or an enemy it can hurt within its move; the transport then counts it as
 * just out of reach.
 */
function busySoldier(t: Turn, u: Unit, move: number): boolean {
  const at = u.y * t.s.width + u.x;
  const steps = fillMoves(t, phantom(t.s.width, 'mech', at, t.me), at, move * 2 - 1, false);
  if (steps.some((c, i) => c >= 0 && captureTarget(t, i) && !seenAt(t, i))) return true;
  const walk = fillMoves(t, u, at, move, true);
  const reach = new Set<number>();
  walk.forEach((c, i) => {
    if (c >= 0) reach.add(i);
  });
  for (const i of ringAround(t, reach)) reach.add(i);
  return visibleEnemies(t).some((e) => reach.has(e.y * t.s.width + e.x) && bestBaseDamage(t.rules, u.type, e) > 0);
}

/** A tile where the transport and the soldier can meet: free, a stop tile, not a site, not a factory of the team. */
function meetingTile(a: Actor, idx: number): boolean {
  const { t } = a;
  const tile = t.s.tiles[idx]!;
  if (occupant(a, idx) || !stopTile(t, idx) || captureTarget(t, idx)) return false;
  return !(FACTORY.includes(tile.terrain) && tile.owner !== null && playerAt(t.s, tile.owner).team === t.view.team);
}

/**
 * AiEmptyTransport_GoToFootUnit: the soldier that asked for a ride (APC:
 * an APC ride, T-Copter: any) and no other transport goes to, then the
 * meeting tile it can walk to that is cheapest for the transport (later on
 * ties); wait there when reached this turn, else head for it. The original
 * breaks ties by the soldier's remembered target, which a stateless player
 * does not have.
 */
function goToFootUnit(a: Actor): Outcome {
  const { t } = a;
  const { s } = t;
  const own = tileOf(a);
  const reach = fillMoves(t, a.u, own, WHOLE_MAP, true);
  const transportReach = a.usable + 1;
  let meet = -1;
  let meetDist = 0x7fff;
  let meetUnit = -1;
  for (const u of s.units) {
    if (u.owner !== t.me || u.carriedBy !== null || !isFootType(u.type) || t.escorted.has(u.id) || claimsLandmass(t, u)) continue;
    const wish = wishOf(t, u);
    if (a.u.type === 'apc' ? wish !== 1 : wish === 0) continue;
    const move = movePoints(s, t.rules, u);
    const at = u.y * s.width + u.x;
    let dist = reach[at]! < 0 ? 0x7fff : reach[at]!;
    let near = false;
    if (dist < transportReach + move && busySoldier(t, u, move)) {
      dist = transportReach + move;
      near = true;
    }
    if (dist > meetDist + move) continue;
    const walk = fillMoves(t, u, at, move, true);
    let tile = -1;
    let tileDist = 0x7fff;
    for (let idx = 0; idx < walk.length; idx++) {
      if (walk[idx]! < 0 || reach[idx]! < 0 || !meetingTile(a, idx) || reach[idx]! > tileDist) continue;
      tile = idx;
      tileDist = reach[idx]!;
    }
    if (tile < 0) continue;
    meet = tile;
    meetUnit = u.id;
    meetDist = near ? Math.min(meetDist, transportReach) : tileDist;
  }
  if (meet < 0) return null;
  t.escorted.add(meetUnit);
  return meetDist < transportReach && reachCost(a, meet) >= 0 ? perform(a, meet, { type: 'wait' }) : moveTowardTile(a, meet);
}

/**
 * AiEmptyTransport_WaitNearBase: toward the tile cheapest to reach within
 * two infantry moves of an own base (one where a unit has already acted
 * does not count), ready for the next soldiers.
 */
function waitNearBase(a: Actor): Outcome {
  const { t } = a;
  const { s } = t;
  const near = new Int16Array(s.tiles.length).fill(-1);
  s.tiles.forEach((tile, idx) => {
    if (tile.terrain !== 'base' || tile.owner !== t.me || seenAt(t, idx)?.done) return;
    const walk = fillMoves(t, phantom(s.width, 'infantry', idx, t.me), idx, 2, true);
    walk.forEach((c, i) => {
      if (c >= 0) near[i] = c;
    });
  });
  const reach = fillMoves(t, a.u, tileOf(a), WHOLE_MAP, true);
  let best = -1;
  let bestCost = 0x7fff;
  for (let idx = 0; idx < reach.length; idx++) {
    if (reach[idx]! < 0 || near[idx]! < 0 || occupant(a, idx) || !canEndMoveAt(a, idx) || neededByAlly(a, idx) || reach[idx]! > bestCost) continue;
    best = idx;
    bestCost = reach[idx]!;
  }
  return best < 0 ? null : moveTowardTile(a, best);
}

/** AiEmptyTransport_Act (phase 16): service, a soldier to fetch, a base to wait by, else the usual wait. */
export function actEmptyTransport(a: Actor): Outcome {
  return firstOf([() => (buildThreat(a), null), () => service(a, () => null), () => goToFootUnit(a), () => waitNearBase(a), () => waitInPlace(a)]);
}

/** AiTurn_BuildCaptureMap: tiles an infantry move (0x80) and a Mech's reach (0x40) away from a site the team does not hold. */
function captureMap(t: Turn): Uint8Array {
  const { s, rules } = t;
  const out = new Uint8Array(s.tiles.length);
  const inf = movePoints(s, rules, phantom(s.width, 'infantry', 0, t.me));
  const mech = rules.units.mech ? movePoints(s, rules, phantom(s.width, 'mech', 0, t.me)) : 0;
  s.tiles.forEach((tile, idx) => {
    if (!captureTarget(t, idx) || !isProperty(tile.terrain)) return;
    fillMoves(t, phantom(s.width, 'infantry', idx, t.me), idx, inf, false).forEach((c, i) => {
      if (c < 0) return;
      out[i]! |= 0x80;
      if (manhattan(t, idx, i) <= mech) out[i]! |= 0x40;
    });
  });
  return out;
}

/** Ai_IsCaptureSiteTaken: an own soldier captures it, or one within 3 infantry moves (a Mech also 2 tiles) is headed for it. */
function siteTaken(t: Turn, idx: number): boolean {
  const { s } = t;
  const here = seenAt(t, idx);
  if (here && here.owner === t.me && here.capture > 0) return true;
  const walk = fillMoves(t, phantom(s.width, 'infantry', idx, t.me), idx, 3, true);
  return s.units.some((u) => {
    const at = u.y * s.width + u.x;
    if (u.owner !== t.me || u.carriedBy !== null || !isFootType(u.type) || walk[at]! < 0 || manhattan(t, idx, at) > 3) return false;
    if (u.type === 'mech' && manhattan(t, idx, at) > 2) return false;
    return headedFor(t, u) === idx;
  });
}

/** MapUnit.aiTarget of a soldier, worked out again: the site it claimed this turn, else the one its capture step heads for. */
function headedFor(t: Turn, u: Unit): number | null {
  return t.finishers.get(u.id) ?? captureSiteFor(newActor(t, u), true)?.idx ?? null;
}

/**
 * Ai_FindCaptureSiteNear: the site within `range` tiles worth the most (HQ
 * 5, base 4, silo 3, airport 2, port and tower 1), later on ties; claimed
 * sites another soldier is about to take are left out.
 */
function siteNear(t: Turn, idx: number, range: number): number | null {
  const value: Partial<Record<TerrainId, number>> = { hq: 5, base: 4, silo: 3, airport: 2, port: 1, comTower: 1 };
  let best: number | null = null;
  let bestValue = -1;
  for (let i = 0; i < t.s.tiles.length; i++) {
    if (manhattan(t, idx, i) > range || !captureTarget(t, i) || (t.claims[i] !== 0 && siteTaken(t, i))) continue;
    const v = value[t.s.tiles[i]!.terrain] ?? 0;
    if (v < bestValue) continue;
    best = i;
    bestValue = v;
  }
  return best;
}

/** Drop the cargo from `stand` onto `drop` and claim the cargo's site. */
function dropFor(a: Actor, cargo: Unit, stand: number, drop: number, site: number): Outcome {
  a.t.claims[site]!++;
  return perform(a, stand, { type: 'unload', drops: [{ unit: cargo.id, x: drop % a.t.s.width, y: Math.floor(drop / a.t.s.width) }] });
}

/**
 * AiTransport_UnloadForCapture: drop the soldier next to a free site in or
 * by the reach (higher walk plus kind bonus wins, then less threat), else,
 * for a soldier, on a tile a move from a site (within 3 tiles for Infantry,
 * 2 for a Mech; the site itself once AI_STEP_ATTACK_DONE is set).
 */
function unloadForCapture(a: Actor): Outcome {
  const { t } = a;
  const { s } = t;
  const cargo = s.units.find((u) => u.id === a.u.cargo[0]);
  if (!cargo) return null;
  const tiles = [...a.moves.reach.keys()];
  const ring = ringAround(t, tiles);
  const cost = (idx: number) => (ring.has(idx) ? 111 : reachCost(a, idx));
  const area = [...tiles, ...ring].sort((x, y) => x - y);
  const stop = (idx: number) => stopTile(t, idx);
  const pick = (site: (idx: number) => number | null): [number, number, number] | null => {
    let best: [number, number, number] | null = null;
    let bestScore = -1;
    let bestThreat = 0x7fff;
    for (const idx of area) {
      if (seenAt(t, idx) && seenAt(t, idx)!.id !== a.u.id) continue;
      const target = site(idx);
      if (target === null) continue;
      const stand = findAttackTile(a, idx, stop);
      if (stand < 0) continue;
      const score = cost(idx) + (MAJOR_BONUS[s.tiles[idx]!.terrain] ?? 0);
      const threat = a.threat.max[idx]! + a.threat.sum[idx]!;
      if (bestScore > score || (bestScore === score && bestThreat < threat)) continue;
      best = [stand, idx, target];
      bestScore = score;
      bestThreat = threat;
    }
    return best;
  };
  const first = pick((idx) => (captureTarget(t, idx) && !(t.claims[idx] !== 0 && !a.step.attackDone && siteTaken(t, idx)) ? idx : null));
  if (first) return dropFor(a, cargo, ...first);
  if (!isFootType(cargo.type)) return null;
  const flags = captureMap(t);
  const bit = cargo.type === 'infantry' ? 0x80 : 0x40;
  const second = pick((idx) => {
    if (!(flags[idx]! & bit)) return null;
    if (a.step.attackDone) return captureTarget(t, idx) ? idx : null;
    return siteNear(t, idx, cargo.type === 'infantry' ? 3 : 2);
  });
  return second ? dropFor(a, cargo, ...second) : null;
}

/**
 * AiLoadedTransport_HeadForSite: toward the site cheapest to reach plus its
 * kind (HQ 0, base and silo 2, airport 3, port and tower 4, others 6),
 * later on ties, unclaimed unless AI_STEP_ATTACK_DONE; claim it.
 */
function headForSite(a: Actor): Outcome {
  const { t } = a;
  const walk = fillMoves(t, a.u, tileOf(a), WHOLE_MAP, false);
  let best = -1;
  let bestScore = 0x7fff;
  for (let idx = 0; idx < walk.length; idx++) {
    if (walk[idx]! < 0 || !captureTarget(t, idx) || (t.claims[idx] !== 0 && !a.step.attackDone)) continue;
    const score = walk[idx]! + (SITE_COST[t.s.tiles[idx]!.terrain] ?? 6);
    if (bestScore < score) continue;
    best = idx;
    bestScore = score;
  }
  if (best < 0) return null;
  t.claims[best]!++;
  return moveTowardTile(a, best);
}

/** AiTransport_Unload (phase 19): drop the soldier for a capture this turn. */
export function unloadTransport(a: Actor): Outcome {
  buildThreat(a);
  return unloadForCapture(a);
}

/** AiLoadedTransport_Act (phase 20): carry the soldier toward a site; once that fails, drop it anywhere useful. */
export function actLoadedTransport(a: Actor): Outcome {
  return firstOf([
    () => (buildThreat(a), null),
    () => headForSite(a),
    () => seekSeaTransport(a),
    () => {
      a.step.attackDone = true;
      return unloadForCapture(a);
    },
    () => headForSite(a),
    () => waitInPlace(a),
  ]);
}
