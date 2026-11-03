import { attackRange, isProperty, sameTeam, tileIndex, type TerrainId, type Unit, type UnitTypeId } from '@awm/engine';
import { STAY, type Outcome } from '../ds/context.js';
import { fillMoves, ringAround } from '../ds/range.js';
import { aiClass, isEnemy, isShip, starValue, tileOf, visibleEnemies, type Actor, type Turn } from './context.js';
import { endStep, moveToward, movePlain, SEARCH_RADIUS } from './move.js';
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
 * The search flood (sub_08058F30 radius 120, flag 0) and its rings
 * (sub_08059AEC: one per point of max range, valued 0x79, 0x7A…): -1 off it.
 */
export function searchFlood(a: Actor): Int16Array {
  const plane = fillMoves(a.t, a.u, tileOf(a), SEARCH_RADIUS, false);
  const marked: number[] = [];
  plane.forEach((v, i) => {
    if (v >= 0) marked.push(i);
  });
  const rings = Math.max(1, attackRange(a.t.s, a.t.rules, a.u)[1]);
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

/** sub_0805F4F8, the fallback: on a map with a port, units a lander carries wait for one (stage 4, transports); until then, the end step. */
const fallback = (a: Actor): Outcome => endStep(a);

/** Mode 1: the nearest HQ of a living enemy army (sub_08058F90); ships the sea, port or shoal tile nearest it within 7 tiles (sub_080590DC). */
function enemyHq(a: Actor, plane: Int16Array): Outcome {
  const { s } = a.t;
  const ship = isShip(a.st);
  const hqs = tilesWhere(a.t, (terrain, owner) => terrain === 'hq' && owner !== null && isEnemy(a.t, owner) && !s.players[owner]!.defeated);
  let best: Entry | null = null;
  for (const idx of hqs) {
    const d = ship ? Math.abs((idx % s.width) - a.u.x) + Math.abs(Math.floor(idx / s.width) - a.u.y) : plane[idx]!;
    if (d >= 0 && (!best || d < best.d)) best = { idx, d };
  }
  if (!best) return fallback(a);
  let goal = best.idx;
  if (ship) {
    const hq = best.idx;
    const plain = (i: number) => Math.abs((i % s.width) - (hq % s.width)) + Math.abs(Math.floor(i / s.width) - Math.floor(hq / s.width));
    const water = tilesWhere(a.t, (terrain, _o, i) => (terrain === 'sea' || terrain === 'port' || terrain === 'shoal') && plain(i) <= 7);
    const shore = nearest(water.map((idx) => ({ idx, d: plain(idx) })), undefined, false);
    if (!shore) return fallback(a);
    goal = shore.idx;
  }
  return moveToward(a, goal) ?? endStep(a);
}

/** Mode 2's pick (sub_08059F24): the nearest own soldier no escort has chosen yet; -1 when none. */
export function escortGoal(a: Actor, plane: Int16Array, claim: boolean): number {
  const { s } = a.t;
  const soldiers = s.units.filter((u) => u.owner === a.t.me && u.carriedBy === null && (u.type === 'infantry' || u.type === 'mech'));
  const list = soldiers.map((u) => ({ idx: tileIndex(s, u.x, u.y), d: plane[tileIndex(s, u.x, u.y)]!, id: u.id }));
  const pick = nearest(list, (e) => e.d >= 0 && !a.t.claims.escort.get(e.id));
  if (pick && claim) a.t.claims.escort.set(pick.id, (a.t.claims.escort.get(pick.id) ?? 0) + 1);
  return pick?.idx ?? -1;
}

/** Mode 2: escort a soldier; ships (sub_0805A008, not read) fall back. */
function escort(a: Actor, plane: Int16Array): Outcome {
  const goal = isShip(a.st) ? -1 : escortGoal(a, plane, true);
  return goal < 0 ? fallback(a) : moveToward(a, goal) ?? endStep(a);
}

/** sub_08061CF8: Σ over enemy armies of their city, base, airport and port counts + 1 (army bytes +0x0C..+0x0F) [inferred: which four kinds]. */
function enemyHoldings(t: Turn): number {
  let e = 0;
  t.s.players.forEach((p) => {
    if (p.defeated || !isEnemy(t, p.index)) return;
    e += 1 + t.s.tiles.filter((tile) => tile.owner === p.index && ['city', 'base', 'airport', 'port'].includes(tile.terrain)).length;
  });
  return e;
}

/** Mode 3's pick (sub_0805EF00): the nearest property the team does not own that holds fewer than n + 1 units of the class. */
export function propertyGoal(a: Actor, plane: Int16Array, claim: boolean): number {
  const { t } = a;
  const props = tilesWhere(t, (terrain, owner) => isProperty(terrain) && (owner === null || !sameTeam(t.s, owner, t.me)));
  const claims = a.cls === 'indirect' ? t.claims.indirect : t.claims.direct;
  const mine = t.s.units.filter((u) => u.owner === t.me && u.carriedBy === null && aiClass(t.rules, u.type) === a.cls).length;
  const n = Math.trunc(mine / Math.max(1, Math.min(t.profile.propertyClaimDivisor, enemyHoldings(t))));
  const pick = nearest(entries(plane, props), (e) => claims[e.idx]! <= n);
  if (pick && claim) claims[pick.idx]!++;
  return pick?.idx ?? -1;
}

function properties(a: Actor, plane: Int16Array): Outcome {
  const goal = propertyGoal(a, plane, true);
  return goal < 0 ? fallback(a) : moveToward(a, goal) ?? endStep(a);
}

/** Mode 4: the nearest enemy unit the army sees that the unit hits for at least 50 base damage (sub_0805EF9C). */
function hunt(a: Actor, plane: Int16Array): Outcome {
  const { s } = a.t;
  const list = visibleEnemies(a.t)
    .filter((e) => plane[tileIndex(s, e.x, e.y)]! > 0 && baseDamage(a.t, a.u, e) >= 50)
    .map((e) => ({ idx: tileIndex(s, e.x, e.y), d: plane[tileIndex(s, e.x, e.y)]! }));
  const pick = nearest(list);
  if (!pick) return fallback(a);
  return moveToward(a, pick.idx) ?? movePlain(a, pick.idx) ?? endStep(a);
}

/** The frontier plane (map + 0x376A, sub_08061B4C): tiles within 3 Infantry steps of a property the army does not own and no own soldier holds. */
function frontier(t: Turn, u: Unit): Uint8Array {
  if (t.frontier) return t.frontier;
  const { s } = t;
  const out = new Uint8Array(s.width * s.height);
  const held = new Set(s.units.filter((o) => o.owner === t.me && o.carriedBy === null && (o.type === 'infantry' || o.type === 'mech')).map((o) => tileIndex(s, o.x, o.y)));
  for (const idx of tilesWhere(t, (terrain, owner, i) => isProperty(terrain) && owner !== t.me && !held.has(i))) {
    fillMoves(t, probe(t, u, 'infantry', idx), idx, 3, false).forEach((c, i) => {
      if (c >= 0) out[i] = 1;
    });
  }
  t.frontier = out;
  return out;
}

/** Mode 5: the nearest own property on the frontier (sub_0805F074); none → mode 3's choice from the same flood. */
function holdFrontier(a: Actor, plane: Int16Array): Outcome {
  const front = frontier(a.t, a.u);
  const own = tilesWhere(a.t, (terrain, owner, i) => isProperty(terrain) && owner === a.t.me && front[i] === 1);
  const pick = nearest(entries(plane, own));
  return pick ? moveToward(a, pick.idx) ?? endStep(a) : properties(a, plane);
}

/** Mode 6: toward the strongest enemy sector (sub_0805F0EC, read in the assembly): `≥` the best sector so far, then strictly more stars. */
function enemyMass(a: Actor, plane: Int16Array): Outcome {
  const { s } = a.t;
  let best = 1;
  let bestStars = 0;
  let goal = -1;
  plane.forEach((d, idx) => {
    if (d < 0) return;
    const v = sectorValue(a.t, idx % s.width, Math.floor(idx / s.width));
    if (best > v) return;
    best = v;
    const stars = starValue(a, idx);
    if (bestStars < stars) {
      bestStars = stars;
      goal = idx;
    }
  });
  return goal < 0 ? fallback(a) : moveToward(a, goal) ?? endStep(a);
}

/** Mode 7: guard the army's own HQ (sub_0805F2B4): tiles 1-5 steps from it, more stars and nearer than any earlier choice. */
function defendHq(a: Actor, plane: Int16Array): Outcome {
  const { s } = a.t;
  const hq = s.tiles.findIndex((tile) => tile.terrain === 'hq' && tile.owner === a.t.me);
  if (hq < 0 || s.players[a.t.me]!.defeated) return endStep(a);
  const around = fillMoves(a.t, probe(a.t, a.u, isShip(a.st) ? 'bomber' : a.u.type, hq), hq, 5, false);
  let bestStars = 0;
  let bestDist = Infinity;
  let goal = -1;
  around.forEach((d, idx) => {
    if (d < 1 || plane[idx]! < 0) return;
    const stars = starValue(a, idx);
    if (stars >= bestStars && d < bestDist) {
      bestStars = stars;
      bestDist = d;
      goal = idx;
    }
  });
  return goal < 0 ? endStep(a) : moveToward(a, goal) ?? endStep(a);
}

const ROUTINES: ((a: Actor, plane: Int16Array) => Outcome)[] = [enemyHq, escort, properties, hunt, holdFrontier, enemyMass, defendHq];

/** sub_0805F4CC: the unit's mode routine; a mode above 7 (a cargo table index) plays 1; mode 0 is no action. */
export function runMode(a: Actor): Outcome {
  const mode = a.mode > 7 ? 1 : a.mode;
  if (mode === 0) return null;
  return ROUTINES[mode - 1]!(a, searchFlood(a)) ?? STAY;
}
