import { movePoints, shownHp, unitCost, unitStats, type TerrainId, type Unit } from '@awm/engine';
import { firstOf, orderOf, tileOf, type Actor, type Outcome, type Turn } from './context.js';
import { claimsLandmass } from './board.js';
import { wishOf } from './capture.js';
import { attackKind, isGround, phantom } from './kinds.js';
import { perform } from './perform.js';
import { fillMoves, manhattan, ringAround, WHOLE_MAP } from './range.js';
import { fitsLander, moveLoaded, unarmed } from './sea-unload.js';
import { service, serviceWantedOf, SUPPLY } from './service.js';
import { countOwn, wantsSeaTransport } from './sites.js';
import { buildThreat } from './threat.js';
import { findAttackTile, moveTowardTile, occupant, reachable, waitInPlace } from './tiles.js';

/**
 * Landers and Black Boats (ai_sea_units.c, ai_transport_act.c): land units
 * that need to cross ask for a boat and walk to where one can meet them; an
 * empty boat fetches them (a Black Boat otherwise repairs), a loaded one
 * lands its cargo (sea-unload.ts).
 */

const SHORE: readonly TerrainId[] = ['shoal', 'port'];
const isShore = (t: Turn, idx: number) => SHORE.includes(t.s.tiles[idx]!.terrain);
const isBoat = (u: Unit) => u.type === 'lander' || u.type === 'blackBoat';
const carries = (t: Turn, boat: Unit, u: Unit) => (unitStats(t.rules, boat.type).carries?.types ?? []).includes(u.type);
const own = (t: Turn) => t.s.units.filter((u) => u.owner === t.me && u.carriedBy === null);

/** AiUnit_BoardSeaTransport: an own boat with room in reach, a Black Boat before a Lander, later on ties. */
function boardSeaTransport(a: Actor): Outcome {
  let best: Unit | null = null;
  for (const idx of reachable(a)) {
    const o = occupant(a, idx);
    if (!o || o.owner !== a.t.me || !isBoat(o) || !carries(a.t, o, a.u) || o.cargo.length >= 2 || !a.moves.ends.has(idx)) continue;
    if (best?.type === 'blackBoat' && o.type === 'lander') continue;
    best = o;
  }
  return best ? perform(a, best.y * a.t.s.width + best.x, { type: 'load' }) : null;
}

/**
 * AiUnit_SeekSeaTransport: a healthy land unit a boat carries, of an army
 * with a sea domain that uses boats, and not keeping to its land: boards a
 * boat in reach, else asks for one and walks to the shore where it and a
 * boat meet soonest (an armed unit only where it can walk), else to the
 * nearest own port.
 */
export function seekSeaTransport(a: Actor): Outcome {
  const { t } = a;
  const { s } = t;
  if (!t.ownSea || (!wantsSeaTransport(t) && countOwn(t, 'lander') === 0 && countOwn(t, 'blackBoat') === 0)) return null;
  if (a.u.hp < 61 || !fitsLander(t, a.u) || claimsLandmass(t, a.u)) return null;
  const board = boardSeaTransport(a);
  if (board) return board;
  t.wishes.set(a.u.id, 2);
  const free = unarmed(t, a.u);
  const mine = fillMoves(t, a.u, tileOf(a), WHOLE_MAP, false);
  const meet = new Int16Array(s.tiles.length).fill(127);
  let found = false;
  for (const boat of own(t)) {
    if (!isBoat(boat) || (boat.type === 'blackBoat' && !carries(t, boat, a.u)) || boat.cargo.length >= 2) continue;
    if (boat.cargo.length && (free || mine[boat.y * s.width + boat.x]! < 0)) continue;
    fillMoves(t, boat, boat.y * s.width + boat.x, WHOLE_MAP, false).forEach((c, i) => {
      if (c < 0 || !isShore(t, i) || c >= meet[i]! || (!free && mine[i]! < 0)) return;
      meet[i] = c;
      found = true;
    });
  }
  let best = -1;
  let bestCost = 0x7fff;
  for (let i = 0; i < mine.length; i++) {
    if (mine[i]! < 0) continue;
    const port = s.tiles[i]!.terrain === 'port' && s.tiles[i]!.owner === t.me;
    const cost = found ? (isShore(t, i) && meet[i] !== 127 ? mine[i]! + meet[i]! : -1) : port ? mine[i]! : -1;
    if (cost < 0 || bestCost < cost) continue;
    best = i;
    bestCost = cost;
  }
  return best < 0 ? null : moveTowardTile(a, best);
}

/** AiSeaTransport_FindPickupTile: the cheapest shore next to the unit the boat reaches (a ship of ours there is fine, not a land or indirect unit). */
function pickupTile(a: Actor, reach: Int16Array, at: number): number {
  let best = -1;
  for (const n of [-a.t.s.width, -1, 1, a.t.s.width].map((d) => at + d)) {
    if (n < 0 || n >= reach.length || manhattan(a.t, n, at) !== 1) continue;
    if (reach[n]! < 0 || reach[n]! > WHOLE_MAP || !isShore(a.t, n)) continue;
    const o = occupant(a, n);
    if (o && (o.owner !== a.t.me || isGround(a.t.rules, o.type) || attackKind(a.t.rules, o.type) === 'indirect')) continue;
    if (best < 0 || reach[n]! <= reach[best]!) best = n;
  }
  return best;
}

/**
 * AiSeaTransport_PickBoardingTile: a shore both the boat and the unit reach
 * this turn: a port at plain cost when the boat is short of fuel, else the
 * cost plus the unit's move; a shore holding one of our ships only when no
 * free one is left.
 */
function boardingTile(a: Actor, reach: Int16Array, u: Unit): number {
  const { t } = a;
  const { s, rules } = t;
  const walk = fillMoves(t, u, u.y * s.width + u.x, movePoints(s, rules, u), true);
  const move = movePoints(s, rules, u);
  const lowFuel = unitStats(rules, a.u.type).fuel > a.u.fuel + 20;
  let best = -1;
  let bestCost = 0x7fff;
  let taken = -1;
  let takenCost = 0x7fff;
  for (let i = 0; i < reach.length; i++) {
    if (reach[i]! < 0 || walk[i]! < 0 || !isShore(t, i)) continue;
    const o = occupant(a, i);
    if (o) {
      if (o.owner !== t.me || isGround(rules, o.type) || attackKind(rules, o.type) === 'indirect' || reach[i]! > takenCost) continue;
      taken = i;
      takenCost = reach[i]!;
      continue;
    }
    const cost = s.tiles[i]!.terrain === 'port' && lowFuel ? reach[i]! : move + reach[i]!;
    if (cost > bestCost) continue;
    best = i;
    bestCost = cost;
  }
  return best >= 0 ? best : taken;
}

/**
 * AiSeaTransport_GoToFootUnit: the unit waiting for a boat (soldiers only
 * for a Black Boat) the boat gets to in the fewest turns, less one per
 * other waiting unit within 4 tiles; meet it at its boarding shore.
 */
function goToWaitingUnit(a: Actor): Outcome {
  const { t } = a;
  const { s } = t;
  const reach = fillMoves(t, a.u, tileOf(a), WHOLE_MAP, true);
  const inside: number[] = [];
  reach.forEach((c, i) => c >= 0 && inside.push(i));
  for (const i of ringAround(t, inside)) reach[i] = 111;
  const waiting = own(t).filter((u) => wishOf(t, u) === 2);
  let best: Unit | null = null;
  let bestScore = 0x7fff;
  for (const u of waiting) {
    const at = u.y * s.width + u.x;
    if (reach[at]! < 0 || t.escorted.has(u.id) || (a.u.type === 'blackBoat' && u.type !== 'infantry' && u.type !== 'mech')) continue;
    const pickup = pickupTile(a, reach, at);
    if (pickup < 0) continue;
    let score = (Math.trunc(reach[pickup]! / Math.max(1, a.usable)) + 1) << 7;
    score -= waiting.filter((o) => manhattan(t, at, o.y * s.width + o.x) <= 4).length;
    if (bestScore < score) continue;
    best = u;
    bestScore = score;
  }
  if (!best) return null;
  const dest = boardingTile(a, reach, best);
  if (dest < 0) return null;
  t.escorted.add(best.id);
  return !occupant(a, dest) && reach[dest]! <= a.usable ? perform(a, dest, { type: 'wait' }) : moveTowardTile(a, dest);
}

/** AiBlackBoat_GetRepairPriority: armed units, 51-70 HP first, then 71-90, 31-50, 11-30, 1-10. */
function repairPriority(t: Turn, u: Unit): number {
  const kind = attackKind(t.rules, u.type);
  if (kind === 'none' || kind === 'bomb' || u.hp >= 91) return 0;
  return u.hp >= 71 ? 4 : u.hp >= 51 ? 5 : u.hp >= 31 ? 3 : u.hp >= 11 ? 2 : 1;
}

/** AiBlackBoat_RepairDamagedUnit: the own unit in reach most worth a repair the player can pay for (priority, then price). */
function repairDamagedUnit(a: Actor): Outcome {
  const { t } = a;
  const { s, rules } = t;
  const area = new Set(reachable(a));
  for (const i of ringAround(t, area)) area.add(i);
  let best: [Unit, number] | null = null;
  for (const idx of [...area].sort((x, y) => x - y)) {
    const u = occupant(a, idx);
    if (!u || u.owner !== t.me || u.type === 'oozium' || u.hp >= 91) continue;
    const perHp = Math.floor(unitCost(s, rules, t.me, u.type) / 10);
    if (s.players[t.me]!.funds < perHp) continue;
    if (best) {
      const [b] = best;
      const pb = repairPriority(t, b);
      const pu = repairPriority(t, u);
      if (!(pb < pu || (pb === pu && Math.floor(unitCost(s, rules, t.me, b.type) / 10) < perHp))) continue;
    }
    const stand = findAttackTile(a, idx);
    if (stand >= 0) best = [u, stand];
  }
  return best ? perform(a, best[1], { type: 'repair', x: best[0].x, y: best[0].y }) : null;
}

/** AiBlackBoat_GoToUnitInNeed: toward the nearest hurt ship, the ship lowest on fuel, the nearest hurt land unit. */
function goToUnitInNeed(a: Actor): Outcome {
  const { t } = a;
  const { s, rules } = t;
  const reach = fillMoves(t, a.u, tileOf(a), WHOLE_MAP, true);
  const inside: number[] = [];
  reach.forEach((c, i) => c >= 0 && inside.push(i));
  for (const i of ringAround(t, inside)) reach[i] = 111;
  let ship: [number, number] | null = null;
  let fuel: [number, number] | null = null;
  let ground: [number, number] | null = null;
  for (let idx = 0; idx < reach.length; idx++) {
    const u = occupant(a, idx);
    if (reach[idx]! < 0 || !u || u.owner !== t.me || u.type === 'oozium') continue;
    const st = unitStats(rules, u.type);
    if (st.unitClass === 'navy') {
      if (u.hp <= 90 && (!ship || reach[idx]! < ship[1])) ship = [idx, reach[idx]!];
      if (isBoat(u) || s.tiles[idx]!.owner === t.me || u.fuel === st.fuel) continue;
      if (u.fuel < (fuel?.[1] ?? 100)) fuel = [idx, u.fuel];
    } else if (u.hp <= 90 && (!ground || reach[idx]! < ground[1])) ground = [idx, reach[idx]!];
  }
  return firstOf([ship, fuel, ground].map((g) => () => (g ? moveTowardTile(a, g[0]) : null)));
}

/**
 * AiSeaTransport_WaitNearPort: the own port cheapest to sail to (one with
 * no own base within 5 counts 256 more), then a free tile a Tank turn
 * around it: the port itself when short of fuel, else a shoal.
 */
function waitNearPort(a: Actor): Outcome {
  const { t } = a;
  const { s, rules } = t;
  const sail = fillMoves(t, a.u, tileOf(a), WHOLE_MAP, false);
  const bases = s.tiles.map((tile, i) => (tile.terrain === 'base' && tile.owner === t.me ? i : -1)).filter((i) => i >= 0);
  let port = -1;
  let portCost = 0x7fff;
  s.tiles.forEach((tile, i) => {
    if (sail[i]! < 0 || tile.terrain !== 'port' || tile.owner !== t.me) return;
    const cost = sail[i]! + (bases.some((b) => manhattan(t, b, i) <= 5) ? 0 : 256);
    if (portCost < cost) return;
    port = i;
    portCost = cost;
  });
  if (port < 0) return null;
  const tank = phantom(s.width, 'tank', port, t.me);
  const around = fillMoves(t, tank, port, movePoints(s, rules, tank), false);
  const move = movePoints(s, rules, a.u);
  const lowFuel = unitStats(rules, a.u.type).fuel > a.u.fuel + 20;
  let best = port;
  let bestCost = 0x7fff;
  for (let i = 0; i < sail.length; i++) {
    if (sail[i]! < 0 || around[i]! < 0 || occupant(a, i)) continue;
    const terrain = s.tiles[i]!.terrain;
    const cost = terrain === 'port' && lowFuel ? sail[i]! : terrain === 'shoal' ? move + sail[i]! : -1;
    if (cost < 0 || bestCost < cost) continue;
    best = i;
    bestCost = cost;
  }
  if (bestCost === 0x7fff && sail[best]! <= a.usable) return null;
  return moveTowardTile(a, best);
}

/** AiSeaTransport_Act (phases 22, 23): service, then fetch, repair, wait by a port, or land the cargo. */
export function actSeaTransport(a: Actor): Outcome {
  const loaded = a.u.cargo.length > 0;
  return firstOf([
    () => (buildThreat(a), null),
    () => service(a, () => null, loaded || a.u.type !== 'lander'),
    () => (loaded ? moveLoaded(a, (u) => orderOf(a.t, u)) : null),
    () => (loaded ? null : goToWaitingUnit(a)),
    () => (!loaded && a.u.type === 'blackBoat' ? repairDamagedUnit(a) ?? goToUnitInNeed(a) : null),
    () => (loaded ? null : waitNearPort(a)),
    () => waitInPlace(a),
  ]);
}

/**
 * AiBlackBoat_Act (phase 6, AiBlackBoat_RepairUnit): repair the own unit in
 * reach that wants supplies and needs the boat (short of ammo or fuel, or
 * under 10 shown HP), the lowest on fuel (later on ties).
 */
export function actBlackBoat(a: Actor): Outcome {
  buildThreat(a);
  const { t } = a;
  let best: [Unit, number] | null = null;
  const area = new Set(reachable(a));
  for (const i of ringAround(t, area)) area.add(i);
  for (const idx of [...area].sort((x, y) => x - y)) {
    const u = occupant(a, idx);
    if (!u || u.owner !== t.me || u.type === 'oozium' || serviceWantedOf(t, u) !== SUPPLY) continue;
    const st = unitStats(t.rules, u.type);
    if (!(u.ammo < st.ammo || u.fuel < st.fuel || shownHp(u.hp) < 10) || (best && best[0].fuel < u.fuel)) continue;
    const stand = findAttackTile(a, idx);
    if (stand >= 0) best = [u, stand];
  }
  return best ? perform(a, best[1], { type: 'repair', x: best[0].x, y: best[0].y }) : null;
}
