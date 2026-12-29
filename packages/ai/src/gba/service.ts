import { canJoin, isProperty, shownHp, tileIndex, type TerrainId, type Unit, type UnitTypeId } from '@awm/engine';
import { firstOf, STAY, type Outcome } from '../ds/context.js';
import { fillMoves, ringAround } from '../ds/range.js';
import { standTile } from './attack.js';
import { isEnemy, mapUnit, reachCost, readsCarried, reserve, reservedOf, searchClass, serviceOf, teamOwned, tileOf, type Actor, type GbaGame } from './context.js';
import { CLASS_ZERO, endStep, floodRing, moveLimit, moveToward, orderOnto, RING, SEARCH_RADIUS, waitAt } from './move.js';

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

/**
 * sub_0805EA54 (AW1 TryJoinDamagedUnit 0x080655B8): at 50 HP or less, join the healthiest own unit of the type it can
 * reach (beyond its own tile) with an HP sum of 100 at most (first slot on ties), and need no service any more;
 * `canJoin` leaves out a unit showing 10 HP, except for an AW1 computer army.
 */
function joinWhenWeak(a: Actor): Outcome {
  if (a.u.hp > 50 || a.u.cargo.length) return null;
  let best: Unit | null = null;
  for (const o of a.t.s.units) {
    if (o.id === a.u.id || readsCarried(a.t, o) || !canJoin(a.t.s, a.t.rules, a.u, o)) continue;
    if (o.hp + a.u.hp > 100 || reachCost(a, tileIndex(a.t.s, o.x, o.y)) <= 0 || (best && o.hp <= best.hp)) continue;
    best = o;
  }
  if (!best) return null;
  a.t.served.add(a.u.id);
  return orderOnto(a, best, 'join', (there) => canJoin(a.t.s, a.t.rules, a.u, there));
}

/** A supplier or supply property of a list, with its flood value. */
interface Source {
  idx: number;
  d: number;
}

/** sub_0805A0EC: own repair properties of the unit's class, empty or its own tile, by distance from a whole-map flood stopped by enemies; nearest, the later on ties. */
function nearestRepair(a: Actor): Source | null {
  const { s } = a.t;
  const own = tileOf(a);
  const kinds = REPAIR[searchClass(a.st)];
  const plane = fillMoves(a.t, a.u, own, SEARCH_RADIUS, true);
  let goal: Source | null = null;
  s.tiles.forEach((tile, idx) => {
    if (tile.owner !== a.u.owner || !kinds.includes(tile.terrain) || plane[idx]! < 0 || (idx !== own && mapUnit(a, idx))) return;
    if (!goal || plane[idx]! <= goal.d) goal = { idx, d: plane[idx]! };
  });
  return goal;
}

/**
 * sub_0805E778: to the nearest repair property: wait there when within this turn's move, else move toward it. AW1
 * (MoveUnitToRepair) compares the way there with the unit's own movement, without the CO's bonus.
 */
function goRepair(a: Actor): Outcome {
  const goal = nearestRepair(a);
  if (!goal) return null;
  const within = reachCost(a, goal.idx) >= 0 && (a.t.game === 'aw2' || goal.d <= moveLimit(a));
  return within ? waitAt(a, goal.idx) : moveToward(a, goal.idx);
}

const isCopter = (type: UnitTypeId) => type === 'bCopter' || type === 'tCopter';

/** TakeNearestListEntry: the smallest value, the later entry on ties. */
const nearestSource = (list: Source[]) => list.reduce<Source | null>((best, e) => (!best || e.d <= best.d ? e : best), null);

/**
 * ListSupplyUnitsInRange 0x08061358: the army's APCs, and for a copter its Cruisers with the second slot free, in the
 * reach and its ring, in slot order. The acting unit is listed too: an APC that needs supply finds itself first, at 0.
 */
function suppliersInReach(a: Actor): Source[] {
  const ring = ringAround(a.t, a.moves.reach.keys());
  const out: Source[] = [];
  for (const o of a.t.s.units) {
    if (o.owner !== a.u.owner || readsCarried(a.t, o) || !(o.type === 'apc' || (isCopter(a.u.type) && o.type === 'cruiser' && o.cargo.length < 2))) continue;
    const idx = tileIndex(a.t.s, o.x, o.y);
    const d = ring.has(idx) ? RING : reachCost(a, idx);
    if (d >= 0) out.push({ idx, d });
  }
  return out;
}

/** The properties that supply a search class: gUnitSupplyPropertyKinds 0x083B7C2E against gTerrainSupplyPropertyKinds 0x083B7C47 (a com tower is drawn as a city). */
const SUPPLY_PROPERTIES: Record<'land' | 'air' | 'sea', readonly TerrainId[]> = { land: ['city', 'hq', 'base', 'comTower'], air: ['airport'], sea: ['port'] };

/**
 * ListSupplySourcesInRange 0x0806145C, row by row over a flood of 120 stopped by enemies: for a copter the army's empty
 * Cruisers, for the others its APCs, and for both the free own properties of the unit's supply kind.
 */
function supplySources(a: Actor): Source[] {
  const copter = isCopter(a.u.type);
  const properties = SUPPLY_PROPERTIES[searchClass(a.st)];
  const out: Source[] = [];
  fillMoves(a.t, a.u, tileOf(a), SEARCH_RADIUS, true).forEach((d, idx) => {
    if (d < 0) return;
    const o = mapUnit(a, idx);
    const tile = a.t.s.tiles[idx]!;
    const source = o
      ? o.owner === a.u.owner && (copter ? o.type === 'cruiser' && !o.cargo.length : o.type === 'apc')
      : tile.owner === a.u.owner && properties.includes(tile.terrain);
    if (source) out.push({ idx, d });
  });
  return out;
}

/**
 * AW1's MoveUnitToSupply 0x080653E8: the nearest supplier at hand, else the nearest source of the whole map. A copter
 * boards a Cruiser within its move (moveLimit); else the unit heads for the pick, which ends the decision
 * (MoveUnitTowardCell never returns), so there is no second choice. Nothing listed: the phase handler runs.
 */
function goSupplyAw1(a: Actor): Outcome {
  const pick = nearestSource(suppliersInReach(a)) ?? nearestSource(supplySources(a));
  if (!pick) return null;
  // At a phantom's tile the cartridge boards whatever Cruiser stands there; only our own with a free place can take us.
  const there = mapUnit(a, pick.idx);
  const open = there?.type === 'cruiser' && there.owner === a.u.owner && there.cargo.length < 2;
  if (!isCopter(a.u.type) || !there || !open || pick.d > moveLimit(a)) return moveToward(a, pick.idx);
  reserve(a.t, there, reservedOf(a.t, there) + 1);
  a.t.served.add(a.u.id);
  a.t.requests.delete(a.u.id);
  return { dest: pick.idx, then: { type: 'load' } };
}

/**
 * sub_0805E87C: to the nearest supplier (sub_0805A268: an own APC, or for a
 * B- or T-Copter an own Cruiser with a free slot) in the reach and its ring,
 * the later on ties; a Cruiser within this turn's move is boarded (action
 * 7). None → toward a supply property (sub_0805A388, not read: the repair
 * list stands in).
 */
function goSupplyAw2(a: Actor): Outcome {
  const { s } = a.t;
  const copter = isCopter(a.u.type);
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
  const o = joinWhenWeak(a) ?? (a.service === 'repair' ? goRepair(a) : a.t.game === 'aw1' ? goSupplyAw1(a) : goSupplyAw2(a));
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
 * at 10 shown HP is passed over in AW2 (0x0805E4EA) and taken by AW1's
 * computer, whose join has no such test (`canJoin`).
 */
export function footJoin(a: Actor): Outcome {
  const { s } = a.t;
  const tiles = [...a.moves.reach.keys()].sort((x, y) => x - y);
  for (const idx of tiles) {
    const o = mapUnit(a, idx);
    if (!o || !canJoin(s, a.t.rules, a.u, o)) continue;
    const tile = s.tiles[idx]!;
    // TryJoinUnitOnProperty asks IsCapturablePropertyAt in AW1: an ally's property is none.
    if (!isProperty(tile.terrain) || (a.t.game === 'aw1' ? teamOwned(a.t, idx) : tile.owner === a.u.owner)) continue;
    if (FOOT_JOIN_FITS[a.t.game](o.hp, a.u.hp)) return { dest: idx, then: { type: 'join' } };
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
    if (o.owner !== a.u.owner || readsCarried(a.t, o) || o.id === a.u.id || o.type === 'stealth') continue;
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
  if (stand < 0) return null;
  // TrySupplyUnitInReach clears the need of the unit it picked (a phantom's too, which the supply does not reach).
  a.t.served.add(pick.id);
  return { dest: stand, then: { type: 'supply' } };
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
