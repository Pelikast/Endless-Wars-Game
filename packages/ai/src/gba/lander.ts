import { unitById, type Unit } from '@awm/engine';
import type { Outcome } from '../ds/context.js';
import { phantom } from '../ds/kinds.js';
import { fillMoves, isShore } from '../ds/range.js';
import { occupied, passable, reachCost, tileOf, type Actor } from './context.js';
import { freeFactories } from './factory.js';
import { endStep, floodRing, moveByFlood, moveLimit, moveToward, SEARCH_RADIUS, waitAt } from './move.js';
import { LANDER_RIDE } from './ride.js';
import { cargoZone, END, sideSuits } from './zones.js';

/**
 * The Lander phases (14 and 15; AW1 13 and 14): sub_0805E160 (AW1
 * 0x08064DA4), docs/research/gba-ai/transport.md § 2. An empty Lander meets
 * the units waiting for one at the shore (the fallback's request 3) or goes
 * home to a port; a loaded one lands its cargo in the zone its cargo's mode
 * picks (zones.ts).
 */

/** A list entry {tile, value} of sub_0805A514 / sub_0805B980. */
interface Entry {
  idx: number;
  d: number;
}

/** sub_08059C00: the smallest value (the later entry on ties), taken out of the list. */
function takeNearest<E extends Entry>(list: E[]): E | null {
  let best = -1;
  list.forEach((e, i) => {
    if (best < 0 || e.d <= list[best]!.d) best = i;
  });
  return best < 0 ? null : list.splice(best, 1)[0]!;
}

/** The sides of a tile on the map, left, right, up, down (the original's order; the last that passes wins). */
function sides(a: Actor, idx: number): number[] {
  const { width, height } = a.t.s;
  const x = idx % width;
  const y = Math.floor(idx / width);
  const out: number[] = [];
  if (x > 0) out.push(idx - 1);
  if (x + 1 < width) out.push(idx + 1);
  if (y > 0) out.push(idx - width);
  if (y + 1 < height) out.push(idx + width);
  return out;
}

const lastSide = (a: Actor, idx: number, ok: (n: number) => boolean) => sides(a, idx).filter(ok).pop() ?? -1;

/** sub_0805ACA8 / sub_0805ACFC (AW1 0x08061D70): an empty shoal or port beside the unit, in the Lander's flood but not at its edge (120) nor on its ring. */
function shoreSide(a: Actor, plane: Int16Array, idx: number): number {
  return lastSide(a, idx, (n) => !occupied(a, n) && plane[n]! >= 0 && plane[n]! < 0x78 && isShore(a.t, n));
}

/** sub_0805A514 (AW1 0x08061600): the army's units waiting for a Lander (request 3), not yet met, in the flood or its ring, with a shore beside them. */
function pickups(a: Actor, plane: Int16Array): (Entry & { unit: Unit })[] {
  const { t } = a;
  const out: (Entry & { unit: Unit })[] = [];
  for (const u of t.s.units) {
    const idx = t.s.width * u.y + u.x;
    if (u.owner !== t.me || u.carriedBy !== null || t.requests.get(u.id) !== LANDER_RIDE || t.claims.escort.get(u.id)) continue;
    if (plane[idx]! >= 0 && shoreSide(a, plane, idx) >= 0) out.push({ idx, d: plane[idx]!, unit: u });
  }
  return out;
}

/**
 * sub_0805E2AC (AW1 0x08064EE0): no one to meet, the Lander heads for the
 * army's free port whose Lander flood reaches it soonest (strictly; a port
 * that cannot reach it reads -1 and wins, a quirk kept), by sub_08059464.
 */
function goHome(a: Actor): Outcome {
  let best = 0x7fff;
  let home = -1;
  for (const f of freeFactories(a.t, a.u)) {
    if (f.kind !== 'port') continue;
    const d = fillMoves(a.t, phantom(a.t.s.width, a.u.type, f.idx, a.t.me), f.idx, SEARCH_RADIUS, false)[tileOf(a)]!;
    if (d < best) {
      best = d;
      home = f.idx;
    }
  }
  return home < 0 ? endStep(a) : moveByFlood(a, home) ?? endStep(a);
}

/**
 * sub_0805E160's empty branch: the nearest waiting unit (flood stopped by
 * enemies, with its ring), marked as met; the Lander waits on the shore beside
 * it when it gets there this turn (the flood back from that tile within its
 * move), else moves toward it.
 */
function meet(a: Actor): Outcome {
  const plane = floodRing(a.t, a.u, tileOf(a), true);
  const list = pickups(a, plane);
  for (let e = takeNearest(list); e; e = takeNearest(list)) {
    const { escort } = a.t.claims;
    escort.set(e.unit.id, (escort.get(e.unit.id) ?? 0) + 1);
    const side = shoreSide(a, plane, e.idx);
    if (side < 0) continue;
    const back = fillMoves(a.t, phantom(a.t.s.width, a.u.type, side, a.t.me), side, SEARCH_RADIUS, true)[tileOf(a)]!;
    // The engine needs the tile in this turn's reach; the original only reads the flood back.
    if (back <= moveLimit(a) && reachCost(a, side) >= 0) return waitAt(a, side);
    return moveToward(a, side) ?? endStep(a);
  }
  return goHome(a);
}

/** The direction of `side` from `idx` as the original codes it (1 up, 2 right, 3 down, 4 left), to keep the second drop off the first's side. */
const dropDirection = (a: Actor, idx: number, side: number) => (side === idx - 1 ? 4 : side === idx + 1 ? 2 : side < idx ? 1 : 3);

/**
 * sub_0805B814 with sub_0805BA34 and sub_0805BC7C (AW1 0x080628DC): from
 * `pos`, empty and open to the Lander, the first cargo lands on the last side
 * open to it; the second on the last other open side when its own routine
 * accepts that land (sub_0805BF3C). The engine also needs the cargo to stand
 * on the Lander's tile (a shoal or a port in the zone).
 */
function landAt(a: Actor, pos: number): Outcome {
  const { s } = a.t;
  const [first, second] = a.u.cargo.map((id) => unitById(s, id));
  if (!first || occupied(a, pos) || !passable(a, pos) || !passable(a, pos, first)) return null;
  const open = (u: Unit) => (n: number) => !occupied(a, n) && passable(a, n, u);
  const side = lastSide(a, pos, open(first));
  if (side < 0) return null;
  const drops = [{ unit: first.id, x: side % s.width, y: Math.floor(side / s.width) }];
  if (second) {
    const taken = dropDirection(a, pos, side);
    const other = lastSide(a, pos, (n) => dropDirection(a, pos, n) !== taken && open(second)(n));
    if (other >= 0 && sideSuits(a.t, second, other)) drops.push({ unit: second.id, x: other % s.width, y: Math.floor(other / s.width) });
  }
  return { dest: pos, then: { type: 'unload', drops } };
}

/** sub_0805BB8C: an empty tile with an empty side Infantry could stand on. */
const landable = (a: Actor, idx: number) =>
  !occupied(a, idx) && sides(a, idx).some((n) => !occupied(a, n) && passable(a, n, phantom(a.t.s.width, 'infantry', n, a.t.me)));

/**
 * sub_0805B744 (AW1 0x0806281C): the first zone tile of this turn's reach
 * (row-major) where a cargo could land is where the Lander unloads; else
 * sub_0805B778 heads for the nearest zone tile beyond this turn's move (the
 * flood not stopped by units), or the end step.
 */
function deliver(a: Actor, zone: Uint8Array): Outcome {
  const limit = moveLimit(a);
  const near = [...a.moves.reach].filter(([idx, r]) => zone[idx] && r.cost <= limit).sort((x, y) => x[0] - y[0]);
  const spot = near.find(([idx]) => landable(a, idx));
  const landed = spot ? landAt(a, spot[0]) : null;
  if (landed) return landed;
  const list: Entry[] = [];
  fillMoves(a.t, a.u, tileOf(a), SEARCH_RADIUS, false).forEach((d, idx) => {
    if (d >= 0 && zone[idx]) list.push({ idx, d });
  });
  for (let e = takeNearest(list); e; e = takeNearest(list)) if (e.d > limit) return moveToward(a, e.idx) ?? endStep(a);
  return endStep(a);
}

/** sub_0805E160: an empty Lander meets the waiting units, a loaded one lands its cargo (sub_0805B3F4). */
export function landerStep(a: Actor): Outcome {
  const cargo = a.u.cargo[0] === undefined ? undefined : unitById(a.t.s, a.u.cargo[0]);
  if (!cargo) return meet(a);
  const zone = cargoZone(a.t, cargo);
  if (zone === END) return endStep(a);
  return zone ? deliver(a, zone) : null;
}
