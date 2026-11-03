import { movePoints, tileIndex, unitStats, type Unit, type UnitTypeId } from '@awm/engine';
import type { Outcome } from '../ds/context.js';
import { phantom } from '../ds/kinds.js';
import { reachCost, tileOf, type Actor, type Turn } from './context.js';
import { floodRing } from './move.js';

/**
 * A soldier asking for a ride and boarding (docs/research/gba-ai/foot.md § 4):
 * sub_0805BFDC sets the request (unit +9 bits 3-5: 1 APC, 2 T-Copter, 3 a
 * lander) when the walk to its goal is long and a transport would be much
 * faster, then sub_0805FB70 boards a transport it can reach this turn. Empty
 * transports answer the requests in phase 10 (transport.ts).
 */

export type Request = 1 | 2 | 3;
export const APC_RIDE: Request = 1;
export const COPTER_RIDE: Request = 2;
export const LANDER_RIDE: Request = 3;

/** sub_08042D1C: a type's movement for the army (CO bonus included). */
export const moveOf = (t: Turn, type: UnitTypeId, idx: number) => movePoints(t.s, t.rules, phantom(t.s.width, type, idx, t.me));

/**
 * sub_0805FC1C: the first own transport (slot order) the unit can reach this
 * turn and fits in: an empty APC or T-Copter (whatever the request), a Lander
 * with a free slot only for a unit waiting for one.
 */
function transportFor(a: Actor, request: Request | undefined): Unit | null {
  const { s, rules } = a.t;
  for (const o of s.units) {
    if (o.owner !== a.u.owner || o.carriedBy !== null || o.id === a.u.id || reachCost(a, tileIndex(s, o.x, o.y)) < 0) continue;
    const carries = unitStats(rules, o.type).carries;
    if (!carries?.types.includes(a.u.type)) continue;
    if ((o.type === 'apc' || o.type === 'tCopter') && o.cargo.length === 0) return o;
    if (o.type === 'lander' && request === LANDER_RIDE && o.cargo.length < carries.capacity) return o;
  }
  return null;
}

/** sub_0805FB70: board the transport found, clearing the request (load, action 7). */
export function board(a: Actor): Outcome {
  const request = a.t.requests.get(a.u.id) as Request | undefined;
  const o = transportFor(a, request);
  if (!o) return null;
  a.t.requests.delete(a.u.id);
  return { dest: tileIndex(a.t.s, o.x, o.y), then: { type: 'load' } };
}

/**
 * sub_0805BFDC(goal, transport, request): nothing while the goal is within two
 * turns' walk (`walk ≤ 2 × move`, `walk` the search flood's cost) or while the
 * ride (`3 × cost / transport move` by the transport's flood, -1 when it
 * cannot get there) is not shorter than `4 × walk / move`; else the request
 * (T-Copter on a map with an airport, else APC). True when it asks.
 */
export function askRide(a: Actor, goal: number, plane: Int16Array): boolean {
  const { t } = a;
  const walk = plane[goal]!;
  const move = moveOf(t, a.u.type, tileOf(a));
  if (walk <= move * 2) return false;
  const type: UnitTypeId = t.mix & 1 ? 'tCopter' : 'apc';
  const ride = Math.trunc((floodRing(t, { ...a.u, type }, tileOf(a), false)[goal]! * 3) / moveOf(t, type, tileOf(a)));
  if (Math.trunc((walk * 4) / move) <= ride) return false;
  t.requests.set(a.u.id, type === 'tCopter' ? COPTER_RIDE : APC_RIDE);
  return true;
}

/** The request, then boarding when a transport is at hand (sub_0805FB70). */
export const requestRide = (a: Actor, goal: number, plane: Int16Array): Outcome => (askRide(a, goal, plane) ? board(a) : null);
