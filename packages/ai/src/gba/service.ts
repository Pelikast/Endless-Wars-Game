import { isProperty, shownHp, tileIndex, type TerrainId, type Unit, type UnitTypeId } from '@awm/engine';
import { firstOf, STAY, type Outcome } from '../ds/context.js';
import { fillMoves, ringAround } from '../ds/range.js';
import { standTile } from './attack.js';
import { isEnemy, reachCost, searchClass, seenAt, serviceOf, tileOf, type Actor, type GbaGame } from './context.js';
import { CLASS_ZERO, endStep, floodRing, moveToward, RING, SEARCH_RADIUS, waitAt } from './move.js';

/**
 * Service and guard (docs/research/gba-ai/service.md): the pre-step that
 * runs before every phase handler for a unit in a repair or supply state
 * (join when weak, else go to a repair property or a supplier), the guard
 * of own cities against enemy Infantry, and the soldiers' joins.
 */

/** Repair properties by search class (gUnknown_085767F2: city and base 2, airport 4, port 6). */
const REPAIR: Record<'land' | 'air' | 'sea', readonly TerrainId[]> = { land: ['city', 'base'], air: ['airport'], sea: ['port'] };

/**
 * sub_0805E5AC (AW1 0x0806515C): a unit on an own city, HQ or lab (AW1: or airport) keeps the tile while an
 * enemy Infantry (not a Mech) is within 3 Infantry steps of the unit's tile. The test reads the unit map and the
 * same-team routine (AW2 sub_08026F9C, AW1 0x08025420) only, never the visibility one: fog hides nothing here.
 * The flood runs from the city (arguments x, y, 1, 3, 0), so the enemy's own tile costs its entry and the city's does not.
 * Waiting in place is no action: the unit stays available to later phases.
 */
export function guard(a: Actor): Outcome {
  const { s } = a.t;
  const own = tileOf(a);
  const tile = s.tiles[own]!;
  if (tile.owner !== a.u.owner || !CLASS_ZERO[a.t.game].has(tile.terrain)) return null;
  const steps = fillMoves(a.t, { ...a.u, type: 'infantry' }, own, 3, false);
  const near = s.units.some((e) => e.type === 'infantry' && e.carriedBy === null && isEnemy(a.t, e.owner) && steps[tileIndex(s, e.x, e.y)]! >= 0);
  return near ? STAY : null;
}

/** sub_0805EA54: at 50 HP or less, join the healthiest own unit of the type it can reach with an HP sum of 100 at most (first slot on ties) and not at 10 shown HP. */
function joinWhenWeak(a: Actor): Outcome {
  if (a.u.hp > 50 || a.u.cargo.length) return null;
  let best: Unit | null = null;
  for (const o of a.t.s.units) {
    if (o.id === a.u.id || o.owner !== a.u.owner || o.carriedBy !== null || o.type !== a.u.type || o.cargo.length) continue;
    // A unit showing 10 HP takes no join (the action menu offers none), whatever the sum.
    if (o.hp + a.u.hp > 100 || shownHp(o.hp) >= 10 || reachCost(a, tileIndex(a.t.s, o.x, o.y)) < 0 || (best && o.hp <= best.hp)) continue;
    best = o;
  }
  return best ? { dest: tileIndex(a.t.s, best.x, best.y), then: { type: 'join' } } : null;
}

/** sub_0805A0EC: own repair properties of the unit's class, empty or its own tile, by distance from a whole-map flood stopped by enemies; nearest, the later on ties. */
function nearestRepair(a: Actor): number {
  const { s } = a.t;
  const own = tileOf(a);
  const kinds = REPAIR[searchClass(a.st)];
  const plane = fillMoves(a.t, a.u, own, SEARCH_RADIUS, true);
  let best = Infinity;
  let goal = -1;
  s.tiles.forEach((tile, idx) => {
    if (tile.owner !== a.u.owner || !kinds.includes(tile.terrain) || plane[idx]! < 0 || (idx !== own && seenAt(a, idx))) return;
    if (plane[idx]! <= best) {
      best = plane[idx]!;
      goal = idx;
    }
  });
  return goal;
}

/** sub_0805E778: to the nearest repair property: wait there when within this turn's move, else move toward it. */
function goRepair(a: Actor): Outcome {
  const goal = nearestRepair(a);
  if (goal < 0) return null;
  return reachCost(a, goal) >= 0 ? waitAt(a, goal) : moveToward(a, goal);
}

/**
 * sub_0805E87C: to the nearest supplier (sub_0805A268: an own APC, or for a
 * B- or T-Copter an own Cruiser with a free slot) in the reach and its ring,
 * the later on ties; a Cruiser within this turn's move is boarded (action
 * 7). None → toward a supply property (sub_0805A388, not read: the repair
 * list stands in).
 */
function goSupply(a: Actor): Outcome {
  const { s } = a.t;
  const copter = a.u.type === 'bCopter' || a.u.type === 'tCopter';
  const ring = ringAround(a.t, a.moves.reach.keys());
  let best = Infinity;
  let pick: Unit | null = null;
  for (const o of s.units) {
    if (o.owner !== a.u.owner || o.carriedBy !== null || o.id === a.u.id) continue;
    if (o.type !== 'apc' && !(copter && o.type === 'cruiser' && o.cargo.length < 2)) continue;
    const idx = tileIndex(s, o.x, o.y);
    const c = ring.has(idx) ? RING : reachCost(a, idx);
    if (c >= 0 && c <= best) {
      best = c;
      pick = o;
    }
  }
  if (!pick) return goRepair(a);
  const goal = tileIndex(s, pick.x, pick.y);
  if (pick.type === 'cruiser' && reachCost(a, goal) >= 0) return { dest: goal, then: { type: 'load' } };
  return moveToward(a, goal);
}

/**
 * sub_0805E9DC, before every phase handler of a unit in a service state that
 * is not capturing: join when weak, else repair or supply; it sets the
 * service move flag (own factories allowed as stops, escape allowed).
 * Nothing found: the phase handler runs.
 */
export function serviceStep(a: Actor): Outcome {
  if (a.service === 'none' || a.u.capture > 0) return null;
  a.serviceMove = true;
  const o = joinWhenWeak(a) ?? (a.service === 'repair' ? goRepair(a) : goSupply(a));
  if (o) return o;
  a.serviceMove = false;
  return null;
}

/**
 * Whether two soldiers' HP fit a foot join, a difference between the games:
 * AW2 adds the shown HP, up to 10; AW1 has no such test and adds the raw
 * 7-bit HP, up to 120 (`cmp #0x78`, 0x0806510A).
 */
const FOOT_JOIN_FITS: Record<GbaGame, (target: number, joiner: number) => boolean> = {
  aw1: (target, joiner) => target + joiner <= 0x78,
  aw2: (target, joiner) => shownHp(target) + shownHp(joiner) <= 10,
};

/**
 * sub_0805E440 (AW1 0x08065068): join the first own soldier of the same type
 * (row-major) on a property the army does not own, when their HP fit. A target
 * at 10 shown HP is passed over: AW2 tests it (0x0805E4EA); AW1 does not and
 * its join (0x08026470) takes such a target, which the engine refuses.
 */
export function footJoin(a: Actor): Outcome {
  const { s } = a.t;
  const tiles = [...a.moves.reach.keys()].sort((x, y) => x - y);
  for (const idx of tiles) {
    const o = seenAt(a, idx);
    if (!o || o.owner !== a.u.owner || o.type !== a.u.type || o.cargo.length) continue;
    const tile = s.tiles[idx]!;
    if (!isProperty(tile.terrain) || tile.owner === a.u.owner) continue;
    if (shownHp(o.hp) < 10 && FOOT_JOIN_FITS[a.t.game](o.hp, a.u.hp)) return { dest: idx, then: { type: 'join' } };
  }
  return null;
}

/** gUnknown_08576828: the supply class of a type (planes 5, copters 2, ships 1, land 0); planes are served first. */
const SUPPLY_CLASS: Partial<Record<UnitTypeId, number>> = {
  fighter: 5, bomber: 5, blackBoat: 5, bCopter: 2, tCopter: 2, battleship: 1, cruiser: 1, lander: 1, sub: 1,
};

/**
 * sub_0805A5E0: the own unit in the supply state on the plane (any type
 * gUnknown_084995A8 lists: not a Stealth) with the least `fuel + (5 − class)
 * × 16`, the first in slot order on ties; null when none.
 */
function supplyPick(a: Actor, plane: (idx: number) => boolean): Unit | null {
  let best = 0x7fff;
  let pick: Unit | null = null;
  for (const o of a.t.s.units) {
    if (o.owner !== a.u.owner || o.carriedBy !== null || o.id === a.u.id || o.type === 'stealth') continue;
    if (!plane(tileIndex(a.t.s, o.x, o.y)) || serviceOf(o) !== 'supply') continue;
    const v = o.fuel + (5 - (SUPPLY_CLASS[o.type] ?? 0)) * 16;
    if (v < best) {
      best = v;
      pick = o;
    }
  }
  return pick;
}

/** sub_0805DA84: resupply a unit in the supply state within the reach and its ring, from the side sub_08058BB4 picks (action 6). */
function supplyAt(a: Actor): Outcome {
  const reach = [...a.moves.reach.keys()];
  const ring = ringAround(a.t, reach);
  const pick = supplyPick(a, (idx) => a.moves.reach.has(idx) || ring.has(idx));
  if (!pick) return null;
  const stand = standTile(a, tileIndex(a.t.s, pick.x, pick.y));
  return stand >= 0 ? { dest: stand, then: { type: 'supply' } } : null;
}

/** Phase 16, sub_0805E3BC (APC): resupply at hand, else toward the unit to supply over the whole map (a flood stopped by enemies), else the end step. */
export function apcRun(a: Actor): Outcome {
  if (a.u.type !== 'apc') return null;
  return firstOf([
    () => supplyAt(a),
    () => {
      const plane = floodRing(a.t, a.u, tileOf(a), true);
      const pick = supplyPick(a, (idx) => plane[idx]! >= 0);
      return pick ? moveToward(a, tileIndex(a.t.s, pick.x, pick.y)) : endStep(a);
    },
  ]);
}
