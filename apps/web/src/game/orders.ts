import { unitById, type Then, type Unit } from '@awm/engine';
import { adjacentAllies, attackTargets, availableActions, dropTiles, type ActionId, type Tile } from '@awm/ai';
import type { MenuItem, Mode, Pending } from './modes.js';
import type { GameSession } from './session.js';

/**
 * What a unit's order opens once its move is chosen (`Pending`): the menu of its orders, the
 * tiles an order picks from, the cargo to unload. Pure functions of the game; the controller
 * enters the mode they return.
 */

type TargetMode = Extract<Mode, { kind: 'target' }>;

/** The menu of the orders the unit can give from the tile it chose; null when it has none. */
export function actionsMode(session: GameSession, p: Pending): Mode | null {
  const u = unitById(session.state, p.unit);
  if (!u) return null;
  const items = availableActions(session.state, session.rules, u, p.x, p.y, session.view()).flatMap((id): MenuItem[] =>
    id === 'unload' ? unloadItems(session, p) : [{ id, enabled: true }],
  );
  return items.length ? { kind: 'menu', menu: { kind: 'actions', index: 0, items }, pending: p } : null;
}

/** The tiles an order picks from: Fire's targets in sight, Repair's allies next to it, a silo's whole map. */
function targetMode(session: GameSession, purpose: 'attack' | 'repair' | 'launch', p: Pending): TargetMode | null {
  const s = session.state;
  const u = unitById(s, p.unit);
  if (!u) return null;
  let tiles: Tile[] = [];
  if (purpose === 'attack') tiles = attackTargets(s, session.rules, u, p.x, p.y, u.x !== p.x || u.y !== p.y, session.view());
  else if (purpose === 'repair') tiles = adjacentAllies(s, u, p.x, p.y).map((o) => [o.x, o.y] as Tile);
  else for (let y = 0; y < s.height; y++) for (let x = 0; x < s.width; x++) tiles.push([x, y]);
  return { kind: 'target', purpose, tiles, pending: p };
}

/** One entry per carried unit that can be dropped, as the games list their transport's cargo. */
function unloadItems(session: GameSession, p: Pending): MenuItem[] {
  return droppableCargo(session, p).map((c) => ({ id: `unload:${c.id}`, enabled: true, cargo: c.id }));
}

/**
 * The menu a drop of `p` is chosen from: the unit's orders before the first one, then the units
 * still to drop and Wait, which plays the order. The highlight is on `cargo`'s entry, if given.
 */
export function dropMenu(session: GameSession, p: Pending, cargo?: number): Mode | null {
  const mode: Mode | null = p.drops.length
    ? { kind: 'menu', menu: { kind: 'unload', index: 0, items: [...unloadItems(session, p), { id: 'wait', enabled: true }] }, pending: p }
    : actionsMode(session, p);
  if (mode?.kind === 'menu' && cargo !== undefined) mode.menu.index = Math.max(0, mode.menu.items.findIndex((i) => i.cargo === cargo));
  return mode;
}

/** Cargo still aboard that has somewhere to go. */
export function droppableCargo(session: GameSession, p: Pending): Unit[] {
  const s = session.state;
  const u = unitById(s, p.unit);
  if (!u) return [];
  const view = session.view();
  const taken = p.drops.map((d) => [d.x, d.y] as Tile);
  return u.cargo
    .filter((id) => !p.drops.some((d) => d.unit === id))
    .flatMap((id) => unitById(s, id) ?? [])
    .filter((c) => dropTiles(s, session.rules, u, c, p.x, p.y, view, taken).length > 0);
}

/**
 * What an order chosen in the menu does next: Fire, Repair and Launch pick a tile (a mode);
 * a silo on a battle satellite's map launches at once, its missile flying to the satellite (engine satellite.ts);
 * the other orders play as they are (a follow-up).
 */
export function orderStep(session: GameSession, id: ActionId, p: Pending): Mode | Then | null {
  if (id === 'launch' && session.state.satellite) return { type: 'launch', x: p.x, y: p.y };
  if (id === 'attack' || id === 'repair' || id === 'launch') return targetMode(session, id, p);
  return { type: id } as Then;
}

/** The tiles cargo `cargoId` can be dropped on, besides those already taken by this unload. */
export function dropMode(session: GameSession, p: Pending, cargoId: number): TargetMode | null {
  const s = session.state;
  const u = unitById(s, p.unit);
  const c = unitById(s, cargoId);
  if (!u || !c) return null;
  const taken = p.drops.map((d) => [d.x, d.y] as Tile);
  return { kind: 'target', purpose: 'drop', tiles: dropTiles(s, session.rules, u, c, p.x, p.y, session.view(), taken), pending: p, cargo: cargoId };
}
