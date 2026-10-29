import { fuelRate, type TerrainId, type Unit } from '@awm/engine';
import { canRepairAt, STAY, tileOf, type Actor, type Outcome } from './context.js';
import { perform } from './perform.js';
import { fillMoves, WHOLE_MAP } from './range.js';
import { moveTowardTile, neededByAlly, occupant, reachCost } from './tiles.js';

/**
 * Repairs and supplies (func_020af5f8 and the routines it calls): a badly
 * hurt unit merges with a twin or heads for a repair property, a unit out of
 * ammo or fuel heads for supplies.
 */

const NO_SERVICE = 0;
const SUPPLY = 1;
export const REPAIR = 2;

/**
 * AiUnit_ChooseServiceWanted: repairs under the profile's HP, supplies when
 * out of ammo or under its fuel percent. The original keeps the wish from one
 * turn to the next (repairs until 61 HP); without memory it is decided anew.
 */
export function serviceWanted(a: Actor): number {
  if (a.u.hp < a.prof.repair) return REPAIR;
  if (a.st.ammo > 0 && a.u.ammo === 0) return SUPPLY;
  if (a.st.fuel > 0 && Math.trunc((a.u.fuel * 100) / a.st.fuel) < a.prof.fuel) return SUPPLY;
  return NO_SERVICE;
}

/** AiUnit_JoinDamagedUnit: at 50 HP or less, merge into the healthiest twin of 90 HP or less in reach (later slot on ties). */
function joinDamagedUnit(a: Actor): Outcome {
  const { s } = a.t;
  if (a.u.hp > 50 || a.u.cargo.length) return null;
  let best: Unit | null = null;
  for (const o of s.units) {
    if (o.id === a.u.id || o.owner !== a.t.me || o.type !== a.u.type || o.carriedBy !== null || o.cargo.length) continue;
    if (o.hp > 90 || o.hp + a.u.hp > 100 || reachCost(a, o.y * s.width + o.x) < 0) continue;
    if (!best || o.hp >= best.hp) best = o;
  }
  return best ? perform(a, best.y * s.width + best.x, { type: 'join' }) : null;
}

const FACTORIES: readonly TerrainId[] = ['base', 'airport', 'port'];

/**
 * The repair tile to head for (AiUnit_HeadForRepairTile, AiUnit_GoToSupply):
 * the cheapest walk, factories counting a turn more (kept free for
 * building); tiles reached this turn must be free of allies' needs and, for
 * repairs, under the danger limits. Later tile on ties.
 */
function repairTile(a: Actor, safe: boolean): number | null {
  const { s, rules } = a.t;
  const cost = fillMoves(a.t, a.u, tileOf(a), WHOLE_MAP, true);
  const air = a.st.unitClass === 'plane' || a.st.unitClass === 'copter';
  let best: number | null = null;
  let bestScore = 0x7fff;
  for (let idx = 0; idx < cost.length; idx++) {
    const c = cost[idx]!;
    if (c < 0 || !canRepairAt(a.t, a.u, idx) || occupant(a, idx)) continue;
    // AiUnit_HasFuelForTile: aircraft must get there on the fuel they have.
    if (air && c * fuelRate(s, rules, a.u.owner) > a.u.fuel) continue;
    const score = c + (FACTORIES.includes(s.tiles[idx]!.terrain) ? a.usable : 0);
    if (c <= a.usable) {
      if (neededByAlly(a, idx)) continue;
      if (safe && (a.threat.max[idx]! > a.prof.maxLimit || a.threat.sum[idx]! > a.prof.sumLimit)) continue;
    }
    if (score <= bestScore) {
      best = idx;
      bestScore = score;
    }
  }
  return best;
}

/** Wait on the repair tile when reached this turn, else walk toward it. */
function goToRepairTile(a: Actor, tile: number | null): Outcome {
  if (tile === null) return null;
  if (reachCost(a, tile) >= 0 && reachCost(a, tile) <= a.usable) return perform(a, tile, { type: 'wait' });
  if (a.step.noAdjust && canRepairAt(a.t, a.u, tileOf(a))) {
    a.t.stayed.add(a.u.id);
    return STAY;
  }
  return moveTowardTile(a, tile);
}

/**
 * func_020af5f8: merge if badly hurt, then the service the unit wants.
 * `attackFirst` is AiUnit_TryAttackBeforeRepair (a heavy hit instead of the
 * trip), passed in by the attack module.
 */
export function service(a: Actor, attackFirst: (a: Actor) => Outcome, supplyOnly = false): Outcome {
  const joined = supplyOnly ? null : joinDamagedUnit(a);
  if (joined) return joined;
  const wanted = serviceWanted(a);
  if (wanted === NO_SERVICE || (supplyOnly && wanted !== SUPPLY)) return null;
  a.step.servicing = true;
  if (wanted === SUPPLY) return goToRepairTile(a, repairTile(a, false));
  return attackFirst(a) ?? goToRepairTile(a, repairTile(a, true));
}
