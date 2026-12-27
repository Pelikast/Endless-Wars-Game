import { playerAt, unitCost, unitStats, type Action, type Ruleset, type TerrainId, type UnitTypeId } from '@awm/engine';
import { isFootType, phantom } from '../ds/kinds.js';
import { landings } from './fields.js';
import { areaAt, ferries, ownsTile, stranded, type Ferry, type Operation } from './operation.js';

/**
 * The crossing's purchases, made with what the computer player under the
 * planner leaves: transports while the army has too few, then troops to fill
 * them.
 */

/** Landers wanted: two, one more for each pile of this much money lying idle, up to the cap. */
const LANDERS = 2;
const PILE = 15000;
const LANDERS_MOST = 5;
/** Troops bought ahead of the places, so a transport coming back finds them on the shore. */
const AHEAD = 1;

const banned = (rules: Ruleset, type: UnitTypeId) => !rules.units[type] || (rules.choice.bannedUnits ?? []).includes(type);

/** The army's free properties of a kind, in reading order. */
function freeSites(op: Operation, terrain: TerrainId): number[] {
  const { s } = op;
  const held = new Set(s.units.filter((u) => u.carriedBy === null).map((u) => u.y * s.width + u.x));
  const out: number[] = [];
  s.tiles.forEach((tile, i) => {
    if (tile.terrain === terrain && ownsTile(op, i) && tile.owner === op.me && !held.has(i)) out.push(i);
  });
  return out;
}

interface Fleet {
  funds: number;
  landers: number;
  copters: number;
  /** Cargo places of the transports. */
  places: number;
  ashore: UnitTypeId[];
  /** The free port whose Lander would reach a landing, -1 for none. */
  port: number;
  portsOnMap: boolean;
}

/** Whether a transport of `type` bought on `idx` would have somewhere to take a soldier. */
const useful = (op: Operation, type: Ferry, idx: number) =>
  !banned(op.rules, type) && landings(op, phantom(op.s.width, type, idx, op.me), [phantom(op.s.width, 'infantry', idx, op.me)]).length > 0;

function fleetOf(op: Operation): Fleet {
  const transports = ferries(op);
  const count = (type: Ferry) => transports.filter((u) => u.type === type).length;
  return {
    funds: playerAt(op.s, op.me).funds,
    landers: count('lander'),
    copters: count('tCopter'),
    places: transports.reduce((n, u) => n + (unitStats(op.rules, u.type).carries?.capacity ?? 0), 0),
    ashore: stranded(op).map((u) => u.type),
    port: freeSites(op, 'port').find((idx) => useful(op, 'lander', idx)) ?? -1,
    portsOnMap: op.s.tiles.some((t) => t.terrain === 'port'),
  };
}

const price = (op: Operation, type: UnitTypeId) => unitCost(op.s, op.rules, op.me, type);

function build(op: Operation, type: UnitTypeId, idx: number): Action | null {
  if (banned(op.rules, type) || price(op, type) > playerAt(op.s, op.me).funds) return null;
  return { type: 'build', x: idx % op.s.width, y: Math.floor(idx / op.s.width), unitType: type };
}

/** A Lander from a port while there are too few; a T-Copter beside them, or two on a map without ports. */
function transportPurchase(op: Operation, f: Fleet): Action | null {
  const wanted = Math.min(LANDERS_MOST, LANDERS + Math.floor(f.funds / PILE));
  if (f.port >= 0 && f.landers < wanted) {
    const lander = build(op, 'lander', f.port);
    if (lander) return lander;
  }
  const airport = freeSites(op, 'airport')[0];
  const copters = f.portsOnMap ? 1 : 2;
  if (airport === undefined || f.copters >= copters || (f.portsOnMap && f.landers === 0) || !useful(op, 'tCopter', airport)) return null;
  return build(op, 'tCopter', airport);
}

/** The troops to embark: soldiers and tanks in turn, the dearer tank when a Lander's price stays in hand. */
function cargoType(op: Operation, f: Fleet): UnitTypeId {
  const soldiers = f.ashore.filter(isFootType).length;
  const vehicles = f.ashore.length - soldiers;
  if (soldiers <= vehicles || f.landers === 0) return 'infantry';
  if (!banned(op.rules, 'mdTank') && f.funds >= price(op, 'mdTank') + price(op, 'lander')) return 'mdTank';
  return !banned(op.rules, 'tank') && f.funds >= price(op, 'tank') ? 'tank' : 'infantry';
}

function cargoPurchase(op: Operation, f: Fleet): Action | null {
  // A base on the enemy's ground feeds the fight there, not the boats: the player under the planner buys at it.
  const base = freeSites(op, 'base').find((idx) => !areaAt(op, idx)?.contested);
  if (base === undefined || f.places === 0 || f.ashore.length >= f.places + AHEAD) return null;
  return build(op, cargoType(op, f), base);
}

/** The crossing's next purchase, or null when it wants nothing (or cannot pay). */
export function crossingPurchase(op: Operation): Action | null {
  const f = fleetOf(op);
  return transportPurchase(op, f) ?? cargoPurchase(op, f);
}

