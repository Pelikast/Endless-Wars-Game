import { canSeeUnit, reachableTiles, unitStats, type UnitTypeId } from '@awm/engine';
import { phantom } from '../ds/kinds.js';
import { forecast, threatTiles } from '../options.js';
import type { Operation } from './operation.js';

/** The enemy fire a crossing keeps clear of. */

/**
 * For each tile, what the enemy units the army sees could take from a unit of
 * `type` standing there next turn, in HP of a hundred (summed, capped at a
 * whole unit): each enemy's move and range, its damage as forecast. Worked out
 * once per decision and type.
 */
export function fireOn(op: Operation, type: UnitTypeId): Uint8Array {
  const cached = op.fire.get(type);
  if (cached) return cached;
  const { s, rules, view } = op;
  const out = new Uint8Array(s.width * s.height);
  for (const u of s.units) {
    if (u.carriedBy !== null || unitStats(rules, u.type).maxRange === 0 || s.players[u.owner]!.team === view.team || !canSeeUnit(s, view.vis, view.team, u)) continue;
    const damage = forecast(s, rules, u, u.x, u.y, phantom(s.width, type, u.y * s.width + u.x, op.me))?.damage;
    if (!damage) continue;
    for (const i of threatTiles(s, rules, u, reachableTiles(s, rules, u).keys())) out[i] = Math.min(100, out[i]! + damage);
  }
  op.fire.set(type, out);
  return out;
}
