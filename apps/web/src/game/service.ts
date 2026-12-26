import type { GameEvent, GameState, Unit } from '@awm/engine';
import type { Sight } from './blasts.js';

/** The labels Dual Strike pops up at a unit: a hidden enemy stopped its move, or it was served. */
export type LabelKind = 'trap' | 'supply' | 'repair';

export interface UnitLabel {
  x: number;
  y: number;
  kind: LabelKind;
}

/** Units that serve their neighbours by an action (`Supply_RefillAdjacentStep`, `RepairTask_ServiceUnit`). */
const SUPPLIERS = new Set(['apc', 'blackBoat']);

/**
 * The labels an action shows, in the game's order: "TRAP!" where a move or a drop was stopped; at the
 * start of a day "SUPPLY" on each of the new player's units that was repaired or refilled
 * (`DailyRepair_Step` and `DailySupply_Step` both use it); after a supplier's action, "REPAIR"
 * on the units it healed and "SUPPLY" on those it refilled. Gains from a power or a structure's
 * healing show nothing. Only what the viewer can see.
 */
export function unitLabels(events: readonly GameEvent[], s: GameState, before: ReadonlyMap<number, Unit>, sight: Sight): UnitLabel[] {
  const labels: UnitLabel[] = [];
  const seen = (x: number, y: number) => !!sight.vis[y * s.width + x];
  for (const e of events) {
    if (e.type !== 'moved' || !e.trapped) continue;
    // A transport stopped at a drop may not have moved at all.
    const stayed = s.units.find((u) => u.id === e.unit);
    const [x, y] = e.path.at(-1) ?? [stayed?.x, stayed?.y];
    if (x !== undefined && y !== undefined && seen(x, y)) labels.push({ x, y, kind: 'trap' });
  }
  if (events.some((e) => e.type === 'power' || e.type === 'structureHealed')) return labels;
  const gained = (u: Unit) => {
    const was = before.get(u.id);
    if (!was || u.carriedBy !== null || !seen(u.x, u.y)) return null;
    if (u.hp > was.hp) return 'hp';
    return u.fuel > was.fuel || u.ammo > was.ammo ? 'supplies' : null;
  };
  if (events.some((e) => e.type === 'turn')) {
    for (const u of s.units) if (u.owner === s.current && gained(u)) labels.push({ x: u.x, y: u.y, kind: 'supply' });
    return labels;
  }
  const moved = events.find((e): e is Extract<GameEvent, { type: 'moved' }> => e.type === 'moved');
  const supplier = moved && s.units.find((u) => u.id === moved.unit && SUPPLIERS.has(u.type));
  if (!supplier) return labels;
  for (const u of s.units) {
    if (u === supplier || Math.abs(u.x - supplier.x) + Math.abs(u.y - supplier.y) !== 1) continue;
    const gain = gained(u);
    if (gain) labels.push({ x: u.x, y: u.y, kind: gain === 'hp' ? 'repair' : 'supply' });
  }
  return labels;
}
