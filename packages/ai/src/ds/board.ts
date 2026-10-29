import { isProperty, unitStats, type Unit } from '@awm/engine';
import { takeable, type Actor, type Outcome, type Turn } from './context.js';
import { attackKind, isFootType, isGround, phantom } from './kinds.js';
import { perform } from './perform.js';
import { fillMoves, WHOLE_MAP } from './range.js';
import { occupant, reachable } from './tiles.js';

/**
 * Foot soldiers taking a ride (ai_foot.c AiFoot_BoardTransport,
 * AiFoot_BoardTransportForSite) and the units that keep to their own land
 * instead (ai_unit_claims.c AiUnit_ClaimLandmass).
 */

/** Map_IsSiloOrCapturableTile: a property to take or a silo not fired yet. */
export const captureTarget = (t: Turn, idx: number) => takeable(t, idx) || t.s.tiles[idx]!.terrain === 'silo';

/** The rule of AiUnit_ClaimLandmass for one unit, given the claimers already on its land. */
function wouldClaim(type: Unit['type'], properties: number, units: number, foot: number): boolean {
  if (isFootType(type)) return properties <= 3 ? foot === 0 : foot <= 1;
  if (properties <= 3) return units === 0;
  return properties <= 6 ? units - foot === 0 : units - foot <= 1;
}

/**
 * AiUnit_ClaimLandmass: with a ground factory and a sea domain, a direct
 * land unit stays on a land that holds properties (none of them an own
 * base) while few others guard it. The original remembers who claimed; here
 * the own direct land units on that land claim in id order by the same rule.
 */
export function claimsLandmass(t: Turn, u: Unit): boolean {
  const { s, rules } = t;
  if (!t.ownSea || !s.tiles.some((tile) => tile.owner === t.me && tile.terrain === 'base')) return false;
  const direct = (o: Unit) => isGround(rules, o.type) && attackKind(rules, o.type) === 'direct';
  if (!direct(u)) return false;
  const at = u.y * s.width + u.x;
  const land = fillMoves(t, phantom(s.width, 'tank', at, t.me), at, WHOLE_MAP, false);
  let properties = 0;
  for (let i = 0; i < land.length; i++) {
    const tile = s.tiles[i]!;
    if (land[i]! < 0 || !isProperty(tile.terrain)) continue;
    if (tile.terrain === 'base' && tile.owner === t.me) return false;
    properties++;
  }
  if (properties === 0) return false;
  let units = 0;
  let foot = 0;
  for (const o of [...s.units].sort((x, y) => x.id - y.id)) {
    if (o.owner !== t.me || o.carriedBy !== null || !direct(o) || land[o.y * s.width + o.x]! < 0) continue;
    const claims = wouldClaim(o.type, properties, units, foot);
    if (o.id === u.id) return claims;
    if (!claims) continue;
    units++;
    if (isFootType(o.type)) foot++;
  }
  return false;
}

/** AiUnit_CanReachCaptureSite: the APC's walk reaches something to take. */
function apcReachesSite(t: Turn, apc: Unit): boolean {
  const walk = fillMoves(t, apc, apc.y * t.s.width + apc.x, WHOLE_MAP, false);
  return walk.some((c, i) => c >= 0 && captureTarget(t, i));
}

/** Which transport a later find may replace: never a T-Copter; a Lander not by an APC; a Black Boat only by a Black Boat or T-Copter. */
function replaces(held: Unit['type'] | null, found: Unit['type']): boolean {
  switch (held) {
    case null:
    case 'apc':
      return true;
    case 'blackBoat':
      return found === 'blackBoat' || found === 'tCopter';
    case 'lander':
      return found !== 'apc';
    default:
      return false;
  }
}

/**
 * AiFoot_BoardTransport (`siteTurns` null: no site to take at all) and
 * AiFoot_BoardTransportForSite (a site that many turns away): board an own
 * transport with room in reach, the later one unless the held one ranks
 * higher; no boat for a site 4 turns away or less; an APC only if it can
 * reach something to take. The original's search flag (unk_0c_4) also keeps
 * boats away, but the same routine clears it whenever a boat is in reach.
 */
export function boardTransport(a: Actor, siteTurns: number | null): Outcome {
  const { t } = a;
  if (siteTurns === null && claimsLandmass(t, a.u)) return null;
  let best: Unit | null = null;
  for (const idx of reachable(a)) {
    const o = occupant(a, idx);
    if (!o || o.owner !== t.me || !a.moves.ends.has(idx)) continue;
    const room = o.type === 'apc' || o.type === 'tCopter' ? o.cargo.length === 0 : o.type === 'lander' || o.type === 'blackBoat' ? o.cargo.length < 2 : false;
    if (!room || !(unitStats(t.rules, o.type).carries?.types ?? []).includes(a.u.type)) continue;
    if (!replaces(best?.type ?? null, o.type)) continue;
    if (siteTurns !== null && siteTurns <= 4 && (o.type === 'lander' || o.type === 'blackBoat')) continue;
    best = o;
  }
  if (!best || (best.type === 'apc' && !apcReachesSite(t, best))) return null;
  return perform(a, best.y * t.s.width + best.x, { type: 'load' });
}
