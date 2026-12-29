import { attackRange, fixesBug, isProperty, playerAt, sameTeam, tileIndex, type GbaTurnStart, type TerrainId, type Unit, type UnitTypeId } from '@awm/engine';
import { STAY, type Outcome } from '../ds/context.js';
import { fillMoves, ringAround } from '../ds/range.js';
import { aiClass, div, holdings, isEnemy, isShip, planMove, searchClass, starValue, teamOwned, tileOf, visibleEnemies, type Actor, type Turn } from './context.js';
import { fallback } from './fallback.js';
import { endStep, moveLimit, moveToward, movePlain, SEARCH_RADIUS } from './move.js';
import { baseDamage, sectorValue } from './sectors.js';

/**
 * The mode routines (unit +0x0B, table gUnknown_085768E0; AW1 0x083B7CC4),
 * docs/research/gba-ai/modes.md § 5: each picks a goal in the unit's search
 * flood, moves toward it and ends with the end step. Mode 0 does nothing:
 * a placed unit with it waits until it can attack.
 */

/** A goal list entry {tile, distance}; sub_08059C00 takes the smallest distance, the later entry on ties. */
interface Entry {
  idx: number;
  d: number;
}

function nearest<E extends Entry>(list: E[], ok: (e: E) => boolean = () => true, laterOnTies = true): E | null {
  let best: E | null = null;
  for (const e of list) if (ok(e) && (!best || e.d < best.d || (laterOnTies && e.d === best.d))) best = e;
  return best;
}

/** A unit of `type` standing on `idx`, for the floods the original runs from a goal or with another type's costs. */
function probe(t: Turn, u: Unit, type: UnitTypeId, idx: number): Unit {
  return { ...u, type, owner: t.me, x: idx % t.s.width, y: Math.floor(idx / t.s.width) };
}

/**
 * The rings of the search flood: AW2 one per point of the max range with the CO's bonus, at least one (sub_08059AEC);
 * AW1 (ExtendRangeByAttackRange) the unit table's max range when above 1, else its min range, so none for an APC.
 */
function ringCount(a: Actor): number {
  if (a.t.game === 'aw2') return Math.max(1, attackRange(a.t.s, a.t.rules, a.u)[1]);
  return a.st.maxRange > 1 ? a.st.maxRange : a.st.minRange;
}

/**
 * AW1's goals that flood without rings (DecideFootSoldierAction, MoveToDefendHq, MoveTowardStrongestEnemySector): a ring
 * tile of the search flood is off theirs.
 */
export const offUnitFlood = (a: Actor, d: number) => d < 0 || (a.t.game === 'aw1' && d > SEARCH_RADIUS);

/**
 * The cost limit of the search flood: 120. AW1's GetAiTravelCostLimit (0x0805FDA8) means to give a land unit on a map
 * with a port maxTravelTurns × move instead, but tests domain 7, which no unit type has; a game with this fixed
 * (`travelLimit`) applies it. The profile byte (0x0E) is `radiusFactor`; 0: no limit. The cartridge's records hold 100,
 * so only a profile with less limits anything (the C would also cut the product to 8 bits, not reproduced).
 */
function travelLimit(a: Actor): number {
  const turns = a.t.profile.radiusFactor;
  const limited = a.t.game === 'aw1' && fixesBug(a.t.s, 'travelLimit') && (a.t.mix & 2) !== 0 && searchClass(a.st) === 'land';
  return limited && turns ? Math.min(SEARCH_RADIUS, turns * planMove(a.t, a.u)) : SEARCH_RADIUS;
}

/**
 * The search flood (sub_08058F30 radius 120, flag 0; see `travelLimit`) and its rings, valued
 * 0x79, 0x7A…: -1 off it.
 */
export function searchFlood(a: Actor): Int16Array {
  const plane = fillMoves(a.t, a.u, tileOf(a), travelLimit(a), false);
  const marked: number[] = [];
  plane.forEach((v, i) => {
    if (v >= 0) marked.push(i);
  });
  const rings = ringCount(a);
  for (let k = 1; k <= rings; k++) {
    const ring = [...ringAround(a.t, marked)];
    for (const i of ring) plane[i] = SEARCH_RADIUS + k;
    marked.push(...ring);
  }
  return plane;
}

const entries = (plane: Int16Array, tiles: number[]): Entry[] => tiles.filter((i) => plane[i]! >= 0).map((idx) => ({ idx, d: plane[idx]! }));

/** Tiles of the map, row-major, that satisfy `f`. */
function tilesWhere(t: Turn, f: (terrain: TerrainId, owner: number | null, idx: number) => boolean): number[] {
  const out: number[] = [];
  t.s.tiles.forEach((tile, i) => {
    if (f(tile.terrain, tile.owner, i)) out.push(i);
  });
  return out;
}

/** A mode's pick when it finds no goal: the fallback (modes 1-6), or the end step (mode 7). */
export const FALLBACK = -1;
const END_STEP = -2;

/** Mode 1: the nearest HQ of a living enemy army (sub_08058F90); ships the sea, port or shoal tile nearest it within 7 tiles (sub_080590DC). */
function enemyHqGoal(a: Actor, plane: Int16Array): number {
  const { s } = a.t;
  const ship = isShip(a.st);
  const hqs = tilesWhere(a.t, (terrain, owner) => terrain === 'hq' && owner !== null && isEnemy(a.t, owner) && !playerAt(s, owner).defeated);
  // AW1 walks the players, not the map (FindNearestEnemyHq 0x0805FE04): the lowest number keeps a tie.
  if (a.t.game === 'aw1') hqs.sort((x, y) => (s.tiles[x]!.owner ?? 0) - (s.tiles[y]!.owner ?? 0));
  let best: Entry | null = null;
  for (const idx of hqs) {
    const d = ship ? Math.abs((idx % s.width) - a.u.x) + Math.abs(Math.floor(idx / s.width) - a.u.y) : plane[idx]!;
    if (d >= 0 && (!best || d < best.d)) best = { idx, d };
  }
  if (!best || !ship) return best?.idx ?? FALLBACK;
  return waterNear(a, best.idx);
}

/**
 * The sea, port or shoal tile nearest an HQ within 7 (sub_080590DC). AW1 (MoveUnitToShoalOrPortNear) measures it with
 * a Fighter's flood, which the weather slows, and ends the decision when there is none.
 */
function waterNear(a: Actor, hq: number): number {
  const { s } = a.t;
  const wet = tilesWhere(a.t, (terrain) => terrain === 'sea' || terrain === 'port' || terrain === 'shoal');
  if (a.t.game === 'aw1') {
    const flood = fillMoves(a.t, probe(a.t, a.u, 'fighter', hq), hq, 7, false);
    return nearest(entries(flood, wet), undefined, false)?.idx ?? END_STEP;
  }
  const plain = (i: number) => Math.abs((i % s.width) - (hq % s.width)) + Math.abs(Math.floor(i / s.width) - Math.floor(hq / s.width));
  return nearest(wet.filter((i) => plain(i) <= 7).map((idx) => ({ idx, d: plain(idx) })), undefined, false)?.idx ?? FALLBACK;
}

/**
 * Mode 2's pick: the nearest own soldier no escort has chosen yet
 * (sub_08059F24, slot order; AW1 ListUntargetedFootSoldiersInRange
 * 0x08061008: row-major order); ships escort the army's Landers instead
 * (sub_0805A008, AW1 0x080610F8: row-major order). The later on ties.
 */
function escortGoal(a: Actor, plane: Int16Array, claim: boolean): number {
  const { s } = a.t;
  const ship = isShip(a.st);
  // AW1 reads the unit map, the deciding unit off it.
  const escorted = s.units.filter(
    (u) => u.owner === a.t.me && u.carriedBy === null && !(a.t.game === 'aw1' && u.id === a.u.id) && (ship ? u.type === 'lander' : u.type === 'infantry' || u.type === 'mech'),
  );
  const list = escorted.map((u) => ({ idx: tileIndex(s, u.x, u.y), d: plane[tileIndex(s, u.x, u.y)]!, id: u.id }));
  if (ship || a.t.game === 'aw1') list.sort((x, y) => x.idx - y.idx);
  const pick = nearest(list, (e) => e.d >= 0 && !a.t.claims.escort.get(e.id));
  if (pick && claim) a.t.claims.escort.set(pick.id, (a.t.claims.escort.get(pick.id) ?? 0) + 1);
  return pick?.idx ?? FALLBACK;
}

/**
 * AW1's count of the army slots a map leaves unused: BuildPlayerEnemyMasks sets a bit for each of the four of another
 * team, and CountPlayerProperties gives 1 for one with nothing. The maps' team bytes give an unused slot a team of its
 * own, but on the three-army maps with two allies (teams 1, 2, 2, 2), where it is theirs.
 */
function unusedSlotEnemies(t: Turn): number {
  const { players } = t.s;
  const last = players[players.length - 1]!;
  const theirsAndMine = !isEnemy(t, last.index) && players.some((p) => p !== last && p.team === last.team);
  return theirsAndMine ? 0 : Math.max(0, 4 - players.length);
}

/**
 * sub_08061CF8: Σ over the living enemy armies of their holdings (+1 each). AW1 (CountEnemyProperties 0x0806871C)
 * counts it once, as its turn starts, over every slot of another team, the defeated and the unused ones included.
 */
export function enemyHoldings(t: Turn): number {
  if (t.turnStart) return t.turnStart.enemyHoldings;
  const aw1 = t.game === 'aw1';
  let e = aw1 ? unusedSlotEnemies(t) : 0;
  for (const p of t.s.players) if ((aw1 || !p.defeated) && isEnemy(t, p.index)) e += holdings(t, p.index);
  return e;
}

/**
 * Mode 3's pick (sub_0805EF00; AW1 ChooseNearestPropertyTarget 0x0806094C): the nearest property the team does not own
 * that holds fewer than n + 1 units of the class, `n = units / min(divisor, enemy holdings)`. AW1 counts the carried
 * units too (CountOwnUnitsByRole 0x0805EFCC) and divides by __divsi3 (a divisor of 0 gives n = 0).
 */
export function propertyGoal(a: Actor, plane: Int16Array, claim: boolean): number {
  const { t } = a;
  const props = tilesWhere(t, (terrain, owner) => isProperty(terrain) && (owner === null || !sameTeam(t.s, owner, t.me)));
  const claims = a.cls === 'indirect' ? t.claims.indirect : t.claims.direct;
  const aw1 = t.game === 'aw1';
  const mine = t.s.units.filter((u) => u.owner === t.me && (aw1 || u.carriedBy === null) && aiClass(t.rules, u.type) === a.cls).length;
  const by = Math.min(t.profile.propertyClaimDivisor, enemyHoldings(t));
  const n = aw1 ? div(mine, by) : Math.trunc(mine / Math.max(1, by));
  const pick = nearest(entries(plane, props), (e) => claims[e.idx]! <= n);
  if (pick && claim) claims[pick.idx]!++;
  return pick?.idx ?? FALLBACK;
}

/**
 * The base damage a target needs to be hunted: AW2 compares it with 49
 * (0x08059D9A); AW1 compares it × 120 (table 0x0811A89C) with 4999
 * (0x08060A5C), so 42 is enough.
 */
const HUNT_DAMAGE = { aw1: 42, aw2: 50 } as const;

/**
 * Mode 4: the nearest enemy unit the army sees that the unit hits for at least HUNT_DAMAGE (sub_0805EF9C).
 * Neither game's list (AW1 0x08060A5C, AW2 0x08059C60) reads a unit's flag byte, so the phantom of a carried
 * unit is hunted too unless the game has this bug fixed (`phantomCargo`).
 */
function huntGoal(a: Actor, plane: Int16Array): number {
  const { s } = a.t;
  const list = visibleEnemies(a.t, !fixesBug(s, 'phantomCargo'))
    .filter((e) => plane[tileIndex(s, e.x, e.y)]! > 0 && baseDamage(a.t, a.u, e) >= HUNT_DAMAGE[a.t.game])
    .map((e) => ({ idx: tileIndex(s, e.x, e.y), d: plane[tileIndex(s, e.x, e.y)]! }));
  return nearest(list)?.idx ?? FALLBACK;
}

/**
 * The properties of the frontier plane: the ones the army does not own that no
 * own soldier holds (sub_08061B4C). AW1 (BuildCaptureOpportunityMap
 * 0x08068570) leaves out an ally's and the ones any allied soldier holds.
 */
function frontSources(t: Turn): number[] {
  const { s } = t;
  const aw1 = t.game === 'aw1';
  const held = new Set(
    s.units
      .filter((o) => (aw1 ? !isEnemy(t, o.owner) : o.owner === t.me) && o.carriedBy === null && (o.type === 'infantry' || o.type === 'mech'))
      .map((o) => tileIndex(s, o.x, o.y)),
  );
  return tilesWhere(t, (terrain, owner, i) => isProperty(terrain) && (aw1 ? !teamOwned(t, i) : owner !== t.me) && !held.has(i));
}

/** What AW1 works out once as its turn starts and a capture on the way would change (StartAiTurn 0x08068308). */
export const turnStartOf = (t: Turn): GbaTurnStart => ({ front: frontSources(t), enemyHoldings: enemyHoldings(t) });

/**
 * The frontier plane (map + 0x376A): tiles within 3 Infantry steps of its
 * properties. AW2 flags them; AW1 counts the properties that reach each tile,
 * from the list of the turn's start.
 */
export function frontier(t: Turn, u: Unit): Uint8Array {
  if (t.frontier) return t.frontier;
  const out = new Uint8Array(t.s.width * t.s.height);
  for (const idx of t.turnStart?.front ?? frontSources(t)) {
    fillMoves(t, probe(t, u, 'infantry', idx), idx, 3, false).forEach((c, i) => {
      if (c >= 0) out[i] = t.game === 'aw1' ? out[i]! + 1 : 1;
    });
  }
  t.frontier = out;
  return out;
}

/** Mode 5: the nearest own property on the frontier (sub_0805F074); none → mode 3's choice from the same flood. */
function frontierGoal(a: Actor, plane: Int16Array, claim: boolean): number {
  const front = frontier(a.t, a.u);
  const own = tilesWhere(a.t, (terrain, owner, i) => isProperty(terrain) && owner === a.t.me && front[i]! > 0);
  return nearest(entries(plane, own))?.idx ?? propertyGoal(a, plane, claim);
}

/**
 * Mode 6: toward the strongest enemy sector (sub_0805F0EC, read in the assembly): `≥` the best sector so far, then
 * strictly more stars. AW1 (MoveTowardStrongestEnemySector 0x08065C20) reads a grid nothing fills
 * (BuildSectorInfluenceMap 0x080696C4 has no caller), so it always falls back, unless the game has this bug fixed
 * (`sectorGrid`).
 */
function massGoal(a: Actor, plane: Int16Array): number {
  const { s } = a.t;
  if (a.t.game === 'aw1' && !fixesBug(s, 'sectorGrid')) return FALLBACK;
  let best = 1;
  let bestStars = 0;
  let goal = FALLBACK;
  plane.forEach((d, idx) => {
    if (offUnitFlood(a, d)) return;
    const v = sectorValue(a.t, idx % s.width, Math.floor(idx / s.width));
    if (best > v) return;
    best = v;
    const stars = starValue(a, idx);
    if (bestStars < stars) {
      bestStars = stars;
      goal = idx;
    }
  });
  return goal;
}

/** Mode 7: guard the army's own HQ (sub_0805F2B4): tiles 1-5 steps from it, more stars and nearer than any earlier choice; none → the end step. */
function defendHqGoal(a: Actor, plane: Int16Array): number {
  const { s } = a.t;
  const hq = s.tiles.findIndex((tile) => tile.terrain === 'hq' && tile.owner === a.t.me);
  if (hq < 0 || playerAt(s, a.t.me).defeated) return END_STEP;
  const around = fillMoves(a.t, probe(a.t, a.u, isShip(a.st) ? 'bomber' : a.u.type, hq), hq, 5, false);
  let bestStars = 0;
  let bestDist = Infinity;
  let goal = END_STEP;
  around.forEach((d, idx) => {
    if (d < 1 || offUnitFlood(a, plane[idx]!)) return;
    const stars = starValue(a, idx);
    if (stars >= bestStars && d < bestDist) {
      bestStars = stars;
      bestDist = d;
      goal = idx;
    }
  });
  return goal;
}

const PICKS: ((a: Actor, plane: Int16Array, claim: boolean) => number)[] = [enemyHqGoal, escortGoal, propertyGoal, huntGoal, frontierGoal, massGoal, defendHqGoal];

/** sub_0805F4CC's mode (a mode above 7, a cargo table index, plays 1). */
const modeIndex = (a: Actor) => (a.mode > 7 ? 1 : a.mode);

/** The goal of the unit's mode routine with its claims (`claim`), FALLBACK when it would fall back; mode 0 has none and no fallback. */
export function modeGoal(a: Actor, plane: Int16Array, claim: boolean): number {
  const mode = modeIndex(a);
  return mode === 0 ? END_STEP : PICKS[mode - 1]!(a, plane, claim);
}

/** The level's wake of the unit (level-options.ts), in turns: soldiers and the other units each have their own, 0 none. */
const wakeTurns = (a: Actor) => (a.cls === 'foot' ? a.t.options.soldierWake : a.t.options.wake) ?? 0;

/** The wake's goal: mode 4's, when it lies within the level's number of turns of the unit; else FALLBACK. */
export function wakeGoal(a: Actor, plane: Int16Array): number {
  const turns = wakeTurns(a);
  if (!turns) return FALLBACK;
  const goal = huntGoal(a, plane);
  return goal !== FALLBACK && plane[goal]! <= turns * moveLimit(a) ? goal : FALLBACK;
}

/**
 * A level's wake (level-options.ts): the original's mode 0 units, and its
 * soldiers with no property to go to, wait until an enemy is in range, so
 * they can be lured and meet the player piecemeal; woken, they hunt as mode 4
 * does an enemy within a few turns of them. Null when there is none.
 */
export function wake(a: Actor, plane?: Int16Array): Outcome {
  if (!wakeTurns(a)) return null;
  const flood = plane ?? searchFlood(a);
  const goal = wakeGoal(a, flood);
  if (goal === FALLBACK) return null;
  return moveToward(a, goal) ?? movePlain(a, goal) ?? endStep(a) ?? STAY;
}

/**
 * sub_0805F4CC: the unit's mode routine: its goal, then sub_080591E4 toward it (mode 4 also by plain distance) and
 * the end step; mode 0 is no action (unless the level wakes it). A mode 4 target on ground the unit cannot enter
 * (flood value above 0x79, the second ring on) is headed for by plain distance alone (AW1 0x08065B58, AW2 0x0805F024).
 * AW1 has no second try below that: MoveUnitTowardCell (0x08060044) always ends the decision, its end step included.
 */
export function runMode(a: Actor): Outcome {
  const mode = modeIndex(a);
  if (mode === 0) return wake(a);
  const plane = searchFlood(a);
  const goal = PICKS[mode - 1]!(a, plane, true);
  if (goal === FALLBACK) return fallback(a) ?? STAY;
  if (goal === END_STEP) return endStep(a) ?? STAY;
  if (mode === 4 && plane[goal]! > SEARCH_RADIUS + 1) return movePlain(a, goal) ?? endStep(a) ?? STAY;
  return moveToward(a, goal) ?? (mode === 4 && a.t.game === 'aw2' ? movePlain(a, goal) : null) ?? endStep(a) ?? STAY;
}
