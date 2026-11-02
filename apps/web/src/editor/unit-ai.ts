import { AI_ORDER_COUNT, aiOrderHasTarget, type GbaUnitAi, type UnitAi } from '@awm/engine';

/**
 * A placed unit's computer-player settings as the editor changes them
 * (Dual Strike's standing orders, Map_PlacePredeployedUnits): the order and
 * the tile orders 8-10 head for, kept valid when the unit or the map moves.
 */

/**
 * Sets the standing order of a unit standing on (x, y), or removes it (null:
 * the computer draws one, as for a unit it buys). Orders 8-10 aim at the
 * unit's own tile until another is picked, as most of Dual Strike's do.
 */
export function setOrder(u: UnitAi, order: number | null, x: number, y: number): boolean {
  if (order !== null && !(Number.isInteger(order) && order >= 0 && order < AI_ORDER_COUNT)) return false;
  if ((u.aiOrder ?? null) === order) return false;
  if (order === null) delete u.aiOrder;
  else u.aiOrder = order;
  if (aiOrderHasTarget(order ?? undefined)) u.aiTarget ??= { x, y };
  else delete u.aiTarget;
  return true;
}

/** Points a unit with order 8-10 at the tile (x, y). */
export function setTarget(u: UnitAi, x: number, y: number): boolean {
  if (!aiOrderHasTarget(u.aiOrder) || (u.aiTarget?.x === x && u.aiTarget.y === y)) return false;
  u.aiTarget = { x, y };
  return true;
}

/** The settings a unit keeps when it is placed again with another owner or HP (an AW1 / AW2 map's AI mode too). */
export function aiOf(u: UnitAi & GbaUnitAi): UnitAi & GbaUnitAi {
  const out: UnitAi & GbaUnitAi = {};
  if (u.aiOrder !== undefined) out.aiOrder = u.aiOrder;
  if (u.aiTarget) out.aiTarget = { ...u.aiTarget };
  if (u.aiRoamsFar !== undefined) out.aiRoamsFar = u.aiRoamsFar;
  if (u.aiMode !== undefined) out.aiMode = u.aiMode;
  return out;
}

/** Moves a unit's target with the map (transform, resize, copy and paste), in place; off the map, the target goes. */
export function moveTarget(u: UnitAi, at: (x: number, y: number) => [number, number] | null): void {
  if (!u.aiTarget) return;
  const p = at(u.aiTarget.x, u.aiTarget.y);
  if (p) u.aiTarget = { x: p[0], y: p[1] };
  else delete u.aiTarget;
}
