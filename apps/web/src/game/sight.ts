import { unitById } from '@awm/engine';
import { attackTargets, type Tile } from '@awm/ai';
import type { Controller } from './controller.js';

/**
 * The tiles a window over the board must leave in sight: the unit about to act on the tile it
 * chose and what its order can pick (the targets of Fire while the action menu is open, the
 * tiles offered while a target is picked), or the base a unit is bought at.
 */
export function tilesInSight(ctrl: Controller): Tile[] {
  const m = ctrl.mode;
  if (m.kind === 'target') {
    const at: Tile = [m.pending.x, m.pending.y];
    // A silo's whole map: the blast follows the cursor.
    return m.purpose === 'launch' ? [at, ctrl.cursor] : [at, ...m.tiles];
  }
  if (m.kind !== 'menu') return [];
  if (m.menu.at) return [m.menu.at];
  const p = m.pending;
  const u = p && unitById(ctrl.session.state, p.unit);
  if (!p || !u) return [];
  const at: Tile = [p.x, p.y];
  if (m.menu.kind !== 'actions' || !m.menu.items.some((it) => it.id === 'attack')) return [at];
  const s = ctrl.session.state;
  return [at, ...attackTargets(s, ctrl.session.rules, u, p.x, p.y, u.x !== p.x || u.y !== p.y, ctrl.session.view())];
}

/**
 * The tiles a sheet across the bottom of the screen makes the board move for: those the player has
 * to touch, so none while a menu is open (a menu hides what is under it, and the board stays where
 * it is). They come in the order a view brings them on screen one after the other: when it cannot
 * hold them all, the last ones stay, so the unit about to act and the tile under the cursor (the
 * target picked) come last.
 */
export function tilesToShow(ctrl: Controller): Tile[] {
  return ctrl.mode.kind === 'target' ? [...tilesInSight(ctrl).reverse(), ctrl.cursor] : [];
}
