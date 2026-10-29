import { isProperty, terrainDefense10, tileMoveCost, unitStats, type TerrainId, type Unit } from '@awm/engine';
import { canRepairAt, tileOf, type Actor, type Outcome, type Turn } from './context.js';
import { attackKind, isFootType, isGround, phantom } from './kinds.js';
import { perform } from './perform.js';
import { fillMoves, neighbours, WHOLE_MAP } from './range.js';
import { searchMoveOf, enemyHasHq } from './targets.js';
import { moveTowardTile, occupant, reachable } from './tiles.js';

/**
 * A loaded Lander or Black Boat (ai_sea_units.c AiSeaTransport_MoveLoaded,
 * ai_unload.c): every shore its cargo could land on is tested by the
 * routine of the cargo's order and scored; the boat unloads on the best one
 * in reach, else sails toward the nearest scored one. A boat's remembered
 * target is not kept (the tests that read it find none).
 */

const SHORE: readonly TerrainId[] = ['shoal', 'port'];
const isShore = (t: Turn, idx: number) => SHORE.includes(t.s.tiles[idx]!.terrain);

/** What a test or score sees: the cargo's walk from one shore. */
interface Landing {
  t: Turn;
  walk: Int16Array;
  /** The first cargo unit (after the original's reordering). */
  first: Unit;
}

const inWalk = (l: Landing, u: Unit) => l.walk[u.y * l.t.s.width + u.x]! >= 0;
const teamUnits = (l: Landing) => l.t.s.units.filter((u) => u.carriedBy === null && l.t.s.players[u.owner]!.team === l.t.view.team && inWalk(l, u));
const enemyUnits = (l: Landing) => l.t.s.units.filter((u) => u.carriedBy === null && l.t.s.players[u.owner]!.team !== l.t.view.team && !l.t.s.players[u.owner]!.defeated && inWalk(l, u));

/** Ai_CountTeamFootUnitsInRange, Ai_CountTeamArmedGroundUnitsInRange, Ai_CountEnemyGroundUnitsInRange. */
const teamFoot = (l: Landing) => teamUnits(l).filter((u) => isFootType(u.type)).length;
const teamArmed = (l: Landing) => teamUnits(l).filter((u) => !isFootType(u.type) && isGround(l.t.rules, u.type) && unitStats(l.t.rules, u.type).minRange !== 0).length;
const enemyGround = (l: Landing) => enemyUnits(l).filter((u) => isGround(l.t.rules, u.type)).length;

/** Ai_ScoreReachableEnemyProperties (`unclaimed`: Ai_ScoreReachableUnclaimedEnemyProperties): 1 per property to take, 30 per HQ. */
function enemyProperties(l: Landing, unclaimed: boolean): number {
  let score = 0;
  l.walk.forEach((c, idx) => {
    const tile = l.t.s.tiles[idx]!;
    if (c < 0 || !isProperty(tile.terrain) || (tile.owner !== null && l.t.s.players[tile.owner]!.team === l.t.view.team)) return;
    if (unclaimed && l.t.claims[idx] !== 0 && tile.terrain !== 'hq') return;
    score += tile.terrain === 'hq' ? 30 : 1;
  });
  return score;
}

/** Ai_TeamFootOrEnemyVehicleInRange. */
const footOrEnemyVehicle = (l: Landing) => teamUnits(l).some((u) => isFootType(u.type)) || enemyUnits(l).some((u) => isGround(l.t.rules, u.type) && !isFootType(u.type));

/** A routine's test and score of one landing (gAiUnloadTest, gAiUnloadScore). */
interface Routine {
  test: (l: Landing) => boolean;
  score: (l: Landing) => number;
  /** AiSeaTransport_ScoreFootUnitsVsProperties scores get a turn of slack when flagged. */
  flagged?: boolean;
}

const cap = (v: number) => (v & 0x80 ? 0x7f : v);

/** func_020b5604: foot soldiers (and APCs) land where few of the team's soldiers cover many properties. */
const FOOT: Routine = {
  test: (l) => {
    const props = enemyGround(l) ? enemyProperties(l, false) : enemyProperties(l, true);
    if (props === 0) return false;
    return teamFoot(l) < props + (enemyGround(l) ? 2 : 1);
  },
  score: (l) => cap(enemyProperties(l, false) + 2 - teamFoot(l)) | (footOrEnemyVehicle(l) ? 0 : 0x80),
  flagged: true,
};

/** func_020b5464 (orders 0 and 1): where the team's armed land units are few against the enemy's. */
const ATTACK: Routine = {
  test: (l) => {
    const enemies = enemyGround(l);
    return enemies !== 0 && teamArmed(l) < enemies + 5;
  },
  score: (l) => {
    const limit = enemyGround(l);
    const armed = teamArmed(l);
    const margin = Math.min(5, limit);
    return cap(Math.abs(limit - armed) + 1) | (limit - margin < armed && limit + margin > armed ? 0x80 : 0);
  },
};

const hqOf = (t: Turn, own: boolean) => t.s.tiles.findIndex((tile) => tile.terrain === 'hq' && tile.owner !== null && (own ? tile.owner === t.me : t.s.players[tile.owner]!.team !== t.view.team));

/** func_020b5268 (order 2, and after order 0): a landing from which the cargo reaches an enemy HQ. */
const ENEMY_HQ: Routine = { test: (l) => l.t.s.tiles.some((tile, i) => tile.terrain === 'hq' && tile.owner !== null && l.t.s.players[tile.owner]!.team !== l.t.view.team && l.walk[i]! > 0), score: () => 1 };
/** func_020b5138 (orders 3 and 5): properties to take outweigh the team's armed units there. */
const PROPERTIES: Routine = { test: (l) => enemyGround(l) !== 0 && enemyProperties(l, false) > teamArmed(l), score: (l) => enemyProperties(l, false) - teamArmed(l) };
/** func_020b501c (order 4): the team's soldiers outnumber its armed units there. */
const ESCORT: Routine = { test: (l) => teamArmed(l) < teamFoot(l), score: (l) => teamFoot(l) - teamArmed(l) };
/** func_020b4e24 (order 6): the cargo reaches the own HQ. */
const OWN_HQ: Routine = { test: (l) => hqOf(l.t, true) >= 0 && l.walk[hqOf(l.t, true)]! > 0, score: () => 1 };

/** The routines a cargo tries in turn (AiSeaTransport_MoveLoaded). */
function routinesFor(t: Turn, first: Unit, order: number): Routine[] {
  if (isFootType(first.type) || first.type === 'apc') return [FOOT];
  const attack = [ATTACK, ENEMY_HQ];
  switch (order) {
    case 2:
      return enemyHasHq(t) ? [ENEMY_HQ] : attack;
    case 3:
    case 5:
      return [PROPERTIES, ...attack];
    case 4:
      return [ESCORT, ...attack];
    case 6:
      return hqOf(t, true) >= 0 ? [OWN_HQ, ...attack] : [PROPERTIES, ...attack];
    default:
      return attack;
  }
}

/** AiTransport_CountUnloadTiles' AiTile_IsFreeForUnitType: a free neighbour the type can stand on. */
function openSidesFor(a: Actor, idx: number, type: Unit['type']): number {
  const { s, rules } = a.t;
  return neighbours(a.t, idx).filter((n) => !occupant(a, n) && tileMoveCost(s, rules, phantom(s.width, type, n, a.t.me), n % s.width, Math.floor(n / s.width)) > 0).length;
}

/** AiTransport_CountUnloadTiles: how many sides the cargo could land on from `idx` (Tank sides stand for vehicles, Infantry sides for soldiers). */
function unloadSides(a: Actor, idx: number, cargo: Unit[]): number {
  const [first, second] = cargo;
  if (!first) return 0;
  if (!second) return openSidesFor(a, idx, first.type);
  const tanks = openSidesFor(a, idx, 'tank');
  if (!isFootType(second.type)) {
    if (!isFootType(first.type)) return tanks;
    return tanks || (openSidesFor(a, idx, 'infantry') ? 1 : 0);
  }
  if (!isFootType(first.type)) return tanks >= 2 ? tanks : openSidesFor(a, idx, 'infantry') ? 1 : 0;
  return openSidesFor(a, idx, 'infantry');
}

/**
 * AiSeaTransport_ScoreUnloadTiles: for each group of shores the boat
 * reaches, the cargo's walk from its first shore is tested; a pass scores
 * every shore of that walk (the highest score stays). Pass or fail, the
 * walk's shores are then struck from the boat's reach (both branches clear
 * the shores of `rangeMap`, still the cargo's walk there), so the next
 * group is tried. 0 where none passed.
 */
function scoreShores(a: Actor, first: Unit, routine: Routine): Uint16Array {
  const { t } = a;
  const boat = fillMoves(t, a.u, tileOf(a), WHOLE_MAP, false);
  const scores = new Uint16Array(t.s.tiles.length);
  const move = (searchMoveOf(t, first) * 3) >> 2;
  for (;;) {
    const shore = boat.findIndex((c, i) => c >= 0 && isShore(t, i));
    if (shore < 0) return scores;
    const walk = fillMoves(t, { ...first, x: shore % t.s.width, y: Math.floor(shore / t.s.width) }, shore, move, false);
    const l: Landing = { t, walk, first };
    const pass = routine.test(l);
    const score = pass ? routine.score(l) & 0xff : 0;
    walk.forEach((c, i) => {
      if (c < 0 || !isShore(t, i)) return;
      if (pass && scores[i]! < score) scores[i] = score;
      boat[i] = -1;
    });
    // The walk starts on the shore; struck anyway so the loop always ends.
    boat[shore] = -1;
  }
}

/** AiTransport_ScoreDropTile: least summed threat first, then a repair tile, then the infantry's stars (not on an own factory). -1 if the cargo cannot land there. */
function dropScore(a: Actor, idx: number, cargo: Unit): number {
  const { s, rules } = a.t;
  if (occupant(a, idx) || tileMoveCost(s, rules, phantom(s.width, cargo.type, idx, a.t.me), idx % s.width, Math.floor(idx / s.width)) <= 0) return -1;
  const tile = s.tiles[idx]!;
  const factory = ['base', 'airport', 'port'].includes(tile.terrain);
  let score = (256 - a.threat.sum[idx]!) << 8;
  if (!factory || tile.owner !== a.t.me) score += (Math.trunc(terrainDefense10(s, rules, phantom(s.width, 'infantry', idx, a.t.me), tile.terrain) / 10) + 1) << 4;
  if (!factory && canRepairAt(a.t, cargo, idx)) score += 0x10000;
  return score;
}

/** AiTransport_FindDropTiles: the best side for each cargo unit (the second on another side); ties by the unit's tie bit. */
function dropTiles(a: Actor, at: number, cargo: Unit[]): number[] {
  const out: number[] = [];
  for (const c of cargo) {
    let best = -1;
    let bestScore = 0;
    for (const n of neighbours(a.t, at)) {
      if (out.includes(n)) continue;
      const score = dropScore(a, n, c);
      if (score < bestScore || (score === bestScore && !a.laterOnTies)) continue;
      best = n;
      bestScore = score;
    }
    if (best < 0) break;
    out.push(best);
  }
  return out;
}

/**
 * AiTransport_UnloadAt: land the first cargo unit, and the second too when
 * a drop tile is left for it (the original also asks the second unit's
 * order whether it has work there; not ported).
 */
function unloadAt(a: Actor, at: number, cargo: Unit[]): Outcome {
  const drops = dropTiles(a, at, cargo);
  if (!drops.length) return null;
  const w = a.t.s.width;
  return perform(a, at, { type: 'unload', drops: drops.map((d, i) => ({ unit: cargo[i]!.id, x: d % w, y: Math.floor(d / w) })) });
}

/** AiTransport_UnloadInReach: the best scored free shore in reach (both units landing first), then the least danger. */
function unloadInReach(a: Actor, scores: Uint16Array, cargo: Unit[]): Outcome {
  let best = -1;
  let bestScore = 0;
  let bestThreat = 0x7fff;
  for (const idx of reachable(a)) {
    if (scores[idx] === 0 || occupant(a, idx)) continue;
    const sides = unloadSides(a, idx, cargo);
    if (sides === 0) continue;
    const score = scores[idx]! | (cargo.length > 1 && sides >= 2 ? 0x100 : 0);
    const threat = a.threat.max[idx]! + 2 * a.threat.sum[idx]!;
    if (bestScore > score || (bestScore === score && (bestThreat < threat || (bestThreat === threat && !a.laterOnTies)))) continue;
    best = idx;
    bestScore = score;
    bestThreat = threat;
  }
  return best < 0 ? null : unloadAt(a, best, cargo);
}

/**
 * AiTransport_HeadForUnloadTile (with the flag's turn of slack:
 * AiTransport_HeadForFlaggedUnloadTile): toward the scored shore fewest
 * turns away beyond this one, the higher score on ties.
 */
function headForShore(a: Actor, scores: Uint16Array, cargo: Unit[], flagged: boolean): Outcome {
  const { t } = a;
  const reach = fillMoves(t, a.u, tileOf(a), WHOLE_MAP, true);
  const per = Math.max(1, a.usable);
  let best = -1;
  let bestTurns = 0x7fff;
  let bestValue = 0;
  for (let idx = 0; idx < reach.length; idx++) {
    const c = reach[idx]!;
    if (c < 0 || c <= a.usable || scores[idx] === 0 || !unloadSides(a, idx, cargo)) continue;
    const turns = Math.trunc(c / per) + (c % per === 0 ? 0 : 1);
    const value = scores[idx]!;
    if (flagged) {
      const bf = bestValue & 0x80;
      const vf = value & 0x80;
      if (bestTurns < turns && (bf || !vf || bestTurns + 1 < turns)) continue;
      if (!bf && vf) {
        if (bestTurns + 1 < turns) continue;
      } else if (bf && !vf) {
        if (bestTurns - 1 <= turns) continue;
      } else if (bestTurns < turns || (bestTurns === turns && bestValue > value)) continue;
    } else if (bestTurns < turns || (bestTurns === turns && bestValue > value)) continue;
    best = idx;
    bestTurns = turns;
    bestValue = value;
  }
  return best < 0 || bestValue === 0 ? null : moveTowardTile(a, best);
}

/** AiSeaTransport_MoveLoaded: soldiers land first, an APC last; the first unit's routines decide where. */
export function moveLoaded(a: Actor, order: (u: Unit) => number): Outcome {
  const { s } = a.t;
  const cargo = a.u.cargo.map((id) => s.units.find((u) => u.id === id)).filter((u): u is Unit => !!u);
  if (cargo.length > 1 && isFootType(cargo[1]!.type) && !isFootType(cargo[0]!.type)) cargo.reverse();
  if (cargo.length > 1 && cargo[0]!.type === 'apc') cargo.reverse();
  const first = cargo[0];
  if (!first) return null;
  for (const routine of routinesFor(a.t, first, order(first))) {
    const scores = scoreShores(a, first, routine);
    if (!scores.some((v) => v !== 0)) continue;
    const o = unloadInReach(a, scores, cargo) ?? (routine.flagged ? headForShore(a, scores, cargo, true) : null) ?? headForShore(a, scores, cargo, false);
    if (o) return o;
  }
  return null;
}

/** Whether a unit is a ground unit the boats carry (gUnitFitsLander). */
export const fitsLander = (t: Turn, u: Unit) => (t.rules.units.lander?.carries?.types ?? []).includes(u.type);

/** Whether an attack kind is none (an unarmed unit may meet a boat anywhere). */
export const unarmed = (t: Turn, u: Unit) => attackKind(t.rules, u.type) === 'none';
