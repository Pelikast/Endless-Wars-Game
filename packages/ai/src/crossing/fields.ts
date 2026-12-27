import { movePoints, tileMoveCost, unitStats, type Unit, type UnitTypeId } from '@awm/engine';
import { isGround, phantom } from '../ds/kinds.js';
import { fillMoves, neighbours, WHOLE_MAP } from '../ds/range.js';
import { fireOn } from './fire.js';
import { areaAt, hasWork, ownsTile, type Operation } from './operation.js';

/**
 * Where a crossing goes: distances over land and sea, the enemy fire to keep
 * clear of, and the tiles to land on and to embark from. Lower scores are
 * better; every tie goes to the earlier tile.
 */

/** A score's weights: a turn at sea, a tile walked after landing, a tile to the enemy HQ, a HP of a hundred the enemy can take on the spot. */
const TURN = 6;
const WALK = 1;
const HQ_PULL = 0.25;
const FIRE = 0.15;

const passableFor = (op: Operation, unit: Unit, idx: number) => tileMoveCost(op.s, op.rules, unit, idx % op.s.width, Math.floor(idx / op.s.width)) > 0;

/** The cost from the nearest of `origins` for a unit of `type` (units ignored): a far tile reads WHOLE_MAP. */
export function distanceFrom(op: Operation, type: UnitTypeId, origins: number[]): Int16Array {
  const out = fillMoves(op, phantom(op.s.width, type, origins[0] ?? 0, op.me), origins, WHOLE_MAP, false);
  for (let i = 0; i < out.length; i++) if (out[i]! < 0) out[i] = WHOLE_MAP;
  return out;
}

/** A landing target: away from home, with work for every unit landed. */
const isTarget = (op: Operation, idx: number, types: readonly UnitTypeId[]) => areaAt(op, idx)?.home === false && types.every((type) => hasWork(op, idx, type));

/** Property tiles the team does not own on the target areas, and among them the enemy headquarters. */
function objectives(op: Operation, types: readonly UnitTypeId[]): { all: number[]; hqs: number[] } {
  const all: number[] = [];
  const hqs: number[] = [];
  op.s.tiles.forEach((tile, i) => {
    if (tile.owner === undefined || !isTarget(op, i, types)) return;
    if (tile.owner !== null && ownsTile(op, i)) return;
    all.push(i);
    if (tile.terrain === 'hq' && tile.owner !== null) hqs.push(i);
  });
  return { all, hqs };
}

export interface Landing {
  idx: number;
  score: number;
}

/**
 * The tiles `tr` can put its cargo down from: on a target area (a shoal or a
 * port for a Lander, any ground for a T-Copter), with a side the cargo can
 * stand on; scored by the turns there, the walk left to a property, the pull
 * of the enemy HQ and the fire on the spot. Best first.
 */
export function landings(op: Operation, tr: Unit, cargo: Unit[]): Landing[] {
  const aboard = cargo.map((c) => c.type);
  const goals = objectives(op, aboard);
  if (!goals.all.length) return [];
  const sail = fillMoves(op, tr, tr.y * op.s.width + tr.x, WHOLE_MAP, false);
  const walk = distanceFrom(op, 'infantry', goals.all);
  const toHq = goals.hqs.length ? distanceFrom(op, 'infantry', goals.hqs) : null;
  const move = movePoints(op.s, op.rules, tr);
  const onTransport = fireOn(op, tr.type);
  const onCargo = cargo.map((c) => ({ c, fire: fireOn(op, c.type) }));
  const out: Landing[] = [];
  for (let idx = 0; idx < sail.length; idx++) {
    if (sail[idx]! < 0 || !isTarget(op, idx, aboard) || !cargo.every((c) => passableFor(op, c, idx))) continue;
    const sides = neighbours(op, idx).filter((n) => op.areaOf[n] === op.areaOf[idx]);
    let risk = onTransport[idx]!;
    let landable = false;
    for (const { c, fire } of onCargo) {
      const open = sides.filter((n) => passableFor(op, c, n));
      if (!open.length) continue;
      landable = true;
      risk += Math.min(...open.map((n) => fire[n]!));
    }
    if (!landable) continue;
    const score = TURN * Math.ceil(sail[idx]! / move) + WALK * walk[idx]! + (toHq ? HQ_PULL * toHq[idx]! : 0) + FIRE * risk;
    out.push({ idx, score });
  }
  return out.sort((a, b) => a.score - b.score);
}

/**
 * The shore an empty transport embarks `waiting` units from: reachable by
 * both, soonest for the later of the two, clear of fire; the team's own port
 * only when nothing else serves (a unit parked there stops the purchases).
 * -1 when no shore joins them.
 */
export function pickupTile(op: Operation, tr: Unit, waiting: Unit[]): number {
  if (!waiting.length) return -1;
  const sail = fillMoves(op, tr, tr.y * op.s.width + tr.x, WHOLE_MAP, false);
  const vehicle = waiting.find((u) => unitStats(op.rules, u.type).unitClass !== 'foot');
  const origins = waiting.map((u) => u.y * op.s.width + u.x);
  const walk = distanceFrom(op, vehicle?.type ?? 'infantry', origins);
  const move = movePoints(op.s, op.rules, tr);
  const fire = fireOn(op, tr.type);
  const areas = new Set(origins.map((i) => op.areaOf[i]!));
  const taken = new Set(op.s.units.filter((u) => u.carriedBy === null && u.id !== tr.id && u.owner !== op.me).map((u) => u.y * op.s.width + u.x));
  let best = -1;
  let bestScore = Infinity;
  for (let idx = 0; idx < sail.length; idx++) {
    if (sail[idx]! < 0 || walk[idx]! >= WHOLE_MAP || !areas.has(op.areaOf[idx]!) || taken.has(idx)) continue;
    if (!waiting.some((c) => isGround(op.rules, c.type) && passableFor(op, c, idx))) continue;
    const later = Math.max(Math.ceil(sail[idx]! / move), Math.ceil(walk[idx]! / 3));
    const port = op.s.tiles[idx]!.terrain === 'port' && ownsTile(op, idx) ? TURN : 0;
    const score = TURN * later + sail[idx]! / move + port + FIRE * fire[idx]!;
    if (score < bestScore) {
      bestScore = score;
      best = idx;
    }
  }
  return best;
}
