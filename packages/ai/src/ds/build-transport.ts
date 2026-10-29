import { inBounds, movePoints, tileMoveCost, unitStats, type Unit, type UnitTypeId } from '@awm/engine';
import { takeable, type Turn } from './context.js';
import { footTransportWish } from './foot.js';
import { attackKind, isFootType, isGround, isSea, phantom } from './kinds.js';
import { WHOLE_MAP } from './range.js';
import { pickFirst, pickForBuild, pickForLander, pickNearestFoot } from './site-pick.js';
import { clearMarks, countOwn, fillFrom, NOTHING, ownTeam, SKIPPED, type Board, type Site } from './sites.js';

/**
 * Step 8 of the purchases (func_02090154, ai_build_units.c,
 * ai_build_transport.c): T-Copters, Landers and Black Boats for the soldiers
 * and vehicles waiting for a ride, Black Boats to support the fleet, APCs.
 * None of these is ever bought by the scores (their profile weight is 0).
 */

/** What a step 8 rule hands back: the factory and the transport. */
export interface Ride {
  site: Site;
  type: UnitTypeId;
}

/** What the transport rules need from the purchase: its board, the player's funds and transportWanted per own unit. */
export interface RideContext {
  b: Board;
  funds: number;
  cost: (type: UnitTypeId) => number;
  available: (type: UnitTypeId) => boolean;
  /** Own foot soldiers (unk_08, Ai_CountUnitsOfAiClass(1)). */
  foot: number;
  wishes: Map<number, number>;
}

/** MapUnit.transportWanted of an own unit (worked out once per purchase). */
export function wishOf(c: Pick<RideContext, 'b' | 'wishes'>, u: Unit): number {
  let w = c.wishes.get(u.id);
  if (w === undefined) {
    w = isFootType(u.type) ? footTransportWish(c.b.t, u) : 0;
    c.wishes.set(u.id, w);
  }
  return w;
}

const canPay = (c: RideContext, type: UnitTypeId) => c.available(type) && c.cost(type) <= c.funds;
const emptyOwn = (t: Turn, type: UnitTypeId) => t.s.units.filter((u) => u.owner === t.me && u.type === type && !u.cargo.length).length;

/**
 * AiTurn_MarkReachableTiles' propertyRegions: how many separate lands an
 * infantry walk splits the properties into.
 */
function propertyRegions(t: Turn): number {
  const seen = new Uint8Array(t.s.tiles.length);
  let regions = 0;
  t.s.tiles.forEach((tile, idx) => {
    if (seen[idx] || !['city', 'base', 'airport', 'port', 'hq', 'lab', 'comTower'].includes(tile.terrain)) return;
    regions++;
    const walk = fillFrom(t, 'infantry', idx, WHOLE_MAP);
    for (let i = 0; i < walk.length; i++) if (walk[i]! >= 0) seen[i] = 1;
  });
  return regions;
}

/**
 * AiTurn_TryBuildTCopterForFoot (no port at all): an airport near own
 * soldiers, on a land with nothing to take under a unit and no armed enemy
 * vehicle, with three soldiers per empty T-Copter, the new one included.
 */
function tCopterForFoot(c: RideContext): Ride | null {
  const { b } = c;
  const { t } = b;
  if (b.sites.some((s) => s.type === 'port')) return null;
  for (;;) {
    const site = pickNearestFoot(b, 'airport');
    if (!site) {
      clearMarks(b);
      return null;
    }
    const walk = fillFrom(t, 'mech', site.idx, WHOLE_MAP);
    let copters = 0;
    let foot = 0;
    let ok = true;
    for (let idx = 0; idx < walk.length && ok; idx++) {
      const u = b.at[idx];
      if (walk[idx]! < 0 || !u) continue;
      if (takeable(t, idx)) ok = false;
      else if (!ownTeam(b, u)) ok = isFootType(u.type) || unitStats(t.rules, u.type).maxRange === 0;
      else if (u.owner === t.me) {
        if (u.type === 'tCopter' && !u.cargo.length) copters++;
        if (isFootType(u.type)) foot++;
      }
    }
    if (ok && (copters + 1) * 3 <= foot) {
      clearMarks(b);
      return { site, type: 'tCopter' };
    }
    site.kind = NOTHING;
  }
}

/** AiTurn_TryBuildTCopter: not past the profile's day on a one-land map; one per ten soldiers (unk_08[3] percent). */
function tCopter(c: RideContext): Ride | null {
  const { t } = c.b;
  const day = t.profile.flags[11] ?? 0;
  if (!canPay(c, 'tCopter') || (day !== 0 && t.s.day > day && propertyRegions(t) === 1)) return null;
  const near = tCopterForFoot(c);
  if (near) return near;
  const site = pickNearestFoot(c.b, 'airport') ?? pickFirst(c.b, 'airport');
  if (!site || c.foot === 0) return null;
  return Math.trunc((countOwn(t, 'tCopter') * 100) / c.foot) < (t.profile.flags[3] ?? 0) ? { site, type: 'tCopter' } : null;
}

/** AiTurn_TryBuildApc: not past the profile's day; one per twenty soldiers (unk_08[4] percent, T-Copters counting). */
function apc(c: RideContext): Ride | null {
  const { t } = c.b;
  const day = t.profile.flags[10] ?? 0;
  if (!canPay(c, 'apc') || (day !== 0 && t.s.day > day)) return null;
  const site = pickNearestFoot(c.b, 'base', true);
  if (!site || c.foot === 0) return null;
  const transports = countOwn(t, 'apc') + countOwn(t, 'tCopter');
  return Math.trunc((transports * 100) / c.foot) < (t.profile.flags[4] ?? 0) ? { site, type: 'apc' } : null;
}

/**
 * The sea a port serves: a Mech walk over the land (110), then one ring of
 * water per Lander move point (RangeMap_SpreadOverSea, marks 111 and up,
 * swept in place row by row).
 */
function portRegion(t: Turn, site: number): Int16Array {
  const { s, rules } = t;
  const map = fillFrom(t, 'mech', site, WHOLE_MAP);
  const boat = phantom(s.width, 'lander', site, t.me);
  const steps = rules.units.lander ? movePoints(s, rules, boat) : 0;
  for (let i = 0; i < steps; i++) {
    const mark = WHOLE_MAP + 1 + i;
    for (let idx = 0; idx < map.length; idx++) {
      if (map[idx]! < 0 || map[idx] === mark) continue;
      const x = idx % s.width;
      const y = Math.floor(idx / s.width);
      if (tileMoveCost(s, rules, { ...boat, x, y }, x, y) <= 0) continue;
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        if (inBounds(s, x + dx, y + dy) && map[idx + dx + dy * s.width]! < 0) map[idx + dx + dy * s.width] = mark;
      }
    }
  }
  return map;
}

interface PortCount {
  footWaiting: number;
  otherWaiting: number;
  footIdle: number;
  vehiclesIdle: number;
  emptyLanders: number;
  emptyBoats: number;
  /** Something to take, or an own airport, on the land part. */
  work: boolean;
  /** An enemy vehicle in the region (land part only for `landOnly`). */
  enemy: boolean;
}

/** The units around a port, as AiTurn_TryBuildLanderNearSite and AiTurn_TryBuildBlackBoatNearSite count them. */
function countAtPort(c: RideContext, site: Site, landOnly: boolean): PortCount {
  const { b } = c;
  const { t } = b;
  const map = portRegion(t, site.idx);
  const n: PortCount = { footWaiting: 0, otherWaiting: 0, footIdle: 0, vehiclesIdle: 0, emptyLanders: 0, emptyBoats: 0, work: false, enemy: false };
  for (let idx = 0; idx < map.length; idx++) {
    const cost = map[idx]!;
    if (cost < 0) continue;
    const land = cost <= WHOLE_MAP;
    const tile = t.s.tiles[idx]!;
    if (land && (takeable(t, idx) || (tile.terrain === 'airport' && tile.owner === t.me))) n.work = true;
    const u = b.at[idx];
    if (!u) continue;
    if (!ownTeam(b, u)) {
      if (!isFootType(u.type) && isGround(t.rules, u.type) && (land || !landOnly)) n.enemy = true;
      continue;
    }
    if (u.owner !== t.me) continue;
    if (land) {
      const waiting = wishOf(c, u) === 2;
      if (waiting && isFootType(u.type)) n.footWaiting++;
      else if (waiting) n.otherWaiting++;
      else if (isFootType(u.type)) n.footIdle++;
      else if (isGround(t.rules, u.type)) n.vehiclesIdle++;
    }
    if (!u.cargo.length && u.type === 'lander') n.emptyLanders++;
    if (!u.cargo.length && u.type === 'blackBoat') n.emptyBoats++;
  }
  return n;
}

const waitingOwn = (c: RideContext, foot: boolean) => c.b.t.s.units.filter((u) => u.owner === c.b.t.me && isFootType(u.type) === foot && wishOf(c, u) === 2).length;

/** AiTurn_TryBuildLander (profile bit 8): first near a port with vehicles to carry, else four waiting units per empty Lander. */
function lander(c: RideContext): Ride | null {
  const { b } = c;
  const { t } = b;
  if (!((t.profile.flags[9] ?? 0) & 8) || !canPay(c, 'lander')) return null;
  for (;;) {
    const site = pickForLander(b);
    if (!site) break;
    const n = countAtPort(c, site, false);
    if (!n.enemy && n.otherWaiting + n.vehiclesIdle !== 0) {
      const foot = Math.max(0, (n.work ? n.footWaiting : n.footWaiting + n.footIdle) - n.emptyBoats * 4);
      if ((n.emptyLanders + 1) * 4 <= n.otherWaiting + foot) {
        clearMarks(b);
        return { site, type: 'lander' };
      }
    }
    site.kind = NOTHING;
  }
  clearMarks(b);
  const site = pickForLander(b) ?? pickFirst(b, 'port');
  const vehicles = waitingOwn(c, false);
  if (!site || vehicles === 0) return null;
  if (countOwn(t, 'lander') !== 0) {
    const foot = Math.max(0, waitingOwn(c, true) - emptyOwn(t, 'blackBoat') * 4);
    if ((emptyOwn(t, 'lander') + 1) * 4 > vehicles + foot) return null;
  }
  return { site, type: 'lander' };
}

/** AiTurn_TryBuildBlackBoatTransport (profile bit 4): three waiting soldiers per empty boat near a port, else four per boat anywhere. */
function blackBoatTransport(c: RideContext): Ride | null {
  const { b } = c;
  const { t } = b;
  if (!((t.profile.flags[9] ?? 0) & 4) || !canPay(c, 'blackBoat')) return null;
  const transports = countOwn(t, 'lander') + countOwn(t, 'blackBoat');
  for (;;) {
    const site = pickNearestFoot(b, 'port');
    if (!site) break;
    const n = countAtPort(c, site, true);
    if (!n.enemy) {
      const foot = n.work ? n.footWaiting : n.footWaiting + n.footIdle;
      const landers = Math.max(0, n.emptyLanders - (n.otherWaiting >> 2));
      if ((n.emptyBoats + 1 + landers) * 3 <= foot) return { site, type: 'blackBoat' };
      if (foot !== 0 && transports === 0) {
        clearMarks(b);
        return { site, type: 'blackBoat' };
      }
    }
    site.kind = NOTHING;
  }
  clearMarks(b);
  const site = pickNearestFoot(b, 'port') ?? pickFirst(b, 'port');
  const foot = waitingOwn(c, true);
  if (!site || foot === 0) return null;
  if (transports !== 0) {
    const spare = Math.max(0, emptyOwn(t, 'lander') - (waitingOwn(c, false) >> 2));
    if ((emptyOwn(t, 'blackBoat') + 1 + spare) * 4 > foot) return null;
  }
  return { site, type: 'blackBoat' };
}

/** AiTurn_TryBuildBlackBoat (profile bit 4): one per three armed ships, the new one included. */
function blackBoat(c: RideContext): Ride | null {
  const { t } = c.b;
  if (!((t.profile.flags[9] ?? 0) & 4) || !canPay(c, 'blackBoat')) return null;
  const site = pickForBuild(c.b, 'port');
  if (!site) return null;
  const armed = t.s.units.filter((u) => u.owner === t.me && isSea(t.rules, u.type) && attackKind(t.rules, u.type) !== 'none').length;
  return armed + 1 < (countOwn(t, 'blackBoat') + 1) * 3 ? null : { site, type: 'blackBoat' };
}

/** func_02090154: the first transport rule that buys. */
export function buyTransport(c: RideContext): Ride | null {
  return tCopter(c) ?? lander(c) ?? blackBoatTransport(c) ?? blackBoat(c) ?? apc(c);
}

/** Step 7 (func_02092134): each factory's walk to the nearest own soldier and to a unit waiting for a boat. */
export function rateFootDistances(c: RideContext): void {
  const { b } = c;
  const { t } = b;
  const fits = new Set(t.rules.units.lander?.carries?.types ?? []);
  for (const site of b.sites) {
    if (site.kind === SKIPPED) continue;
    const walk = fillFrom(t, 'infantry', site.idx, WHOLE_MAP);
    for (let idx = 0; idx < walk.length; idx++) {
      const u = b.at[idx];
      if (walk[idx]! < 0 || !u || u.owner !== t.me) continue;
      if (isFootType(u.type)) site.nearFoot = Math.min(site.nearFoot, walk[idx]!);
      if (fits.has(u.type) && wishOf(c, u) === 2) site.nearWaiting = Math.min(site.nearWaiting, walk[idx]!);
    }
  }
}
