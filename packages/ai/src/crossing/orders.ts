import { movePoints, pathTo, unitById, unitStats, type Action, type Then, type Unit } from '@awm/engine';
import { fogSafe } from '../ds/turn.js';
import { fillMoves, isShore, WHOLE_MAP } from '../ds/range.js';
import { attackTargets, destinations, dropTiles, visibleUnitAt, type Moves, type Tile } from '../options.js';
import { distanceFrom, landings, pickupTile } from './fields.js';
import { fireOn } from './fire.js';
import { carries, ferries, isStranded, ownsTile, stranded, tileOfUnit, type Operation } from './operation.js';

/**
 * The crossing's unit orders, one action per call: first the transports (land
 * the cargo, sail to a landing, or meet the units waiting), then the stranded
 * units (board, or walk to the shore their transport makes for). A unit the
 * planner has no order for is left to the computer player.
 */

/** A landing this much worse than the best one is still taken when it is at hand. */
const AT_HAND = 8;

const movesOf = (op: Operation, u: Unit) => destinations(op.s, op.rules, u, op.view);

function order(op: Operation, u: Unit, moves: Moves, dest: number, then: Then = { type: 'wait' }): Action {
  return fogSafe(op.s, op.rules, { type: 'move', unit: u.id, path: pathTo(op.s, moves.reach, dest), then });
}

/** The tiles of this turn's reach where `u` may stop alone. */
function stops(op: Operation, u: Unit, moves: Moves): number[] {
  const { width } = op.s;
  return [...moves.ends].filter((i) => !visibleUnitAt(op.s, op.view, i % width, Math.floor(i / width), u.id)).sort((a, b) => a - b);
}

/** The stop of the reach with the least `cost`, the unit's own tile winning ties. */
function bestStop(op: Operation, u: Unit, moves: Moves, cost: (idx: number) => number): number {
  const here = tileOfUnit(op, u);
  let best = here;
  let value = cost(here);
  for (const idx of stops(op, u, moves)) {
    const v = cost(idx);
    if (v < value) {
      value = v;
      best = idx;
    }
  }
  return best;
}

/** Toward `goal` as far as this turn goes, keeping out of the enemy's fire where it can. */
function sail(op: Operation, tr: Unit, moves: Moves, goal: number): Action {
  const field = fillMoves(op, { ...tr, x: goal % op.s.width, y: Math.floor(goal / op.s.width) }, goal, WHOLE_MAP, false);
  const fire = fireOn(op, tr.type);
  // A whole unit's worth of fire on the way costs four tiles: enough to go round, never enough to stay put.
  const dest = bestStop(op, tr, moves, (idx) => (field[idx]! < 0 ? Infinity : field[idx]! + fire[idx]! / 25));
  return order(op, tr, moves, dest);
}

/** The drops of `cargo` from `at`: each on the free side nearest a property to take and least under fire; null when none can land. */
function drops(op: Operation, tr: Unit, cargo: Unit[], at: number, walk: Int16Array): Then | null {
  const { s, rules, view } = op;
  const x = at % s.width;
  const y = Math.floor(at / s.width);
  const out: { unit: number; x: number; y: number }[] = [];
  const taken: Tile[] = [];
  for (const c of cargo) {
    const tiles = dropTiles(s, rules, tr, c, x, y, view, taken);
    const fire = fireOn(op, c.type);
    const cost = ([tx, ty]: Tile) => walk[ty * s.width + tx]! + fire[ty * s.width + tx]! / 25;
    const tile = tiles.sort((a, b) => cost(a) - cost(b))[0];
    if (!tile) continue;
    taken.push(tile);
    out.push({ unit: c.id, x: tile[0], y: tile[1] });
  }
  return out.length ? { type: 'unload', drops: out } : null;
}

/** Whether a stranded unit still to move can board `tr` where it lies this turn. */
function boarderAtHand(op: Operation, tr: Unit): boolean {
  const at = tileOfUnit(op, tr);
  return isShore(op, at) && stranded(op).some((u) => !u.done && carries(op, tr, u.type) && movesOf(op, u).ends.has(at));
}

/** A loaded transport: wait for the unit about to board, else unload on the best landing at hand, else sail for it. */
function deliver(op: Operation, tr: Unit): Action | null {
  const moves = movesOf(op, tr);
  const here = tileOfUnit(op, tr);
  if (boarderAtHand(op, tr)) return order(op, tr, moves, here);
  const cargo = tr.cargo.map((id) => unitById(op.s, id)!);
  const sites = landings(op, tr, cargo);
  const best = sites[0];
  if (!best) return null;
  const free = new Set(stops(op, tr, moves)).add(here);
  const walk = distanceFrom(op, 'infantry', [best.idx]);
  for (const site of sites) {
    if (site.score > best.score + AT_HAND) break;
    const then = free.has(site.idx) ? drops(op, tr, cargo, site.idx, walk) : null;
    if (then) return order(op, tr, moves, site.idx, then);
  }
  return sail(op, tr, moves, best.idx);
}

/** The stranded units `tr` could take, in slot order. */
const waitingFor = (op: Operation, tr: Unit) => stranded(op).filter((u) => carries(op, tr, u.type));

/** An empty transport: to the shore where the waiting units embark; null with nobody to take. */
function meet(op: Operation, tr: Unit): Action | null {
  const goal = pickupTile(op, tr, waitingFor(op, tr));
  if (goal < 0) return null;
  const moves = movesOf(op, tr);
  return stops(op, tr, moves).includes(goal) || goal === tileOfUnit(op, tr) ? order(op, tr, moves, goal) : sail(op, tr, moves, goal);
}

export function ferryOrder(op: Operation): Action | null {
  for (const tr of ferries(op)) {
    if (tr.done) continue;
    const action = tr.cargo.length ? deliver(op, tr) : meet(op, tr);
    if (action) return action;
  }
  return null;
}

/** Where the transports with room for `u` take their passengers on, or else the nearest shore. */
function shoreFor(op: Operation, u: Unit, transports: Unit[]): number {
  const area = op.areaOf[tileOfUnit(op, u)];
  for (const tr of transports) {
    const at = tileOfUnit(op, tr);
    const goal = tr.cargo.length || tr.done ? at : pickupTile(op, tr, waitingFor(op, tr));
    if (goal >= 0 && op.areaOf[goal] === area) return goal;
  }
  const walk = distanceFrom(op, u.type, [tileOfUnit(op, u)]);
  let best = -1;
  walk.forEach((d, i) => {
    if (d < WHOLE_MAP && isShore(op, i) && op.areaOf[i] === area && (best < 0 || d < walk[best]!)) best = i;
  });
  return best;
}

/** A property the army deploys from: a unit waiting there would stop its purchases. */
const ownFactory = (op: Operation, idx: number) => ownsTile(op, idx) && ['base', 'airport', 'port'].includes(op.s.tiles[idx]!.terrain);

function boardOrder(op: Operation, u: Unit): Action | null {
  const transports = ferries(op).filter((tr) => carries(op, tr, u.type));
  // With nothing to carry it, the unit is the computer player's to move.
  if (!transports.length) return null;
  const moves = movesOf(op, u);
  const at = transports.find((tr) => moves.ends.has(tileOfUnit(op, tr)));
  if (at) return order(op, u, moves, tileOfUnit(op, at), { type: 'load' });
  const fights = unitStats(op.rules, u.type).maxRange > 0 &&
    [...moves.ends].some((i) => attackTargets(op.s, op.rules, u, i % op.s.width, Math.floor(i / op.s.width), i !== tileOfUnit(op, u), op.view).length > 0);
  if (fights) return null;
  const goal = shoreFor(op, u, transports);
  if (goal < 0) return null;
  const field = distanceFrom(op, u.type, [goal]);
  // Off the shore (the transport must be able to stop there) and off the factories.
  const clear = (idx: number) => !isShore(op, idx) && !ownFactory(op, idx);
  const dest = bestStop(op, u, moves, (idx) => (clear(idx) ? field[idx]! : WHOLE_MAP + field[idx]!));
  return order(op, u, moves, dest);
}

export function cargoOrder(op: Operation): Action | null {
  for (const u of op.s.units) {
    if (u.done || !isStranded(op, u) || movePoints(op.s, op.rules, u) === 0) continue;
    const action = boardOrder(op, u);
    if (action) return action;
  }
  return null;
}
