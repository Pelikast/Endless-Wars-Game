import { Container, Rectangle, type Renderer } from 'pixi.js';
import type { Unit, UnitTypeId } from '@awm/engine';
import { animatedSprites, extractCanvas } from './readback.js';
import type { BoardTheme } from './theme.js';

/** Pixels of a unit's picture: the GBA tiles' own size, as on the board at its smallest. */
const SIZE = 16;

/** A unit as the interface pictures it: whole, resting, facing left. */
function restingUnit(type: UnitTypeId): Unit {
  return { id: 0, type, owner: 0, x: 0, y: 0, hp: 100, fuel: 0, ammo: 0, done: false, dived: false, capture: 0, cargo: [], carriedBy: null, paralysed: false };
}

/**
 * Pictures of units drawn once by the board's theme (`theme.unit`, the only place units are
 * drawn) through the board's renderer, as data URLs for the interface (the build menu, the
 * tile card), one per unit type and army.
 */
export function unitPictures(renderer: Renderer, theme: BoardTheme): (type: UnitTypeId, army: string) => string {
  const cache = new Map<string, string>();
  return (type, army) => {
    const key = `${type}:${army}`;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const root = new Container();
    root.addChild(theme.unit(restingUnit(type), { army, shownHp: 10, hpHidden: false, done: false, dived: false, capturing: false, loaded: false, faceRight: false, supply: null }, SIZE));
    for (const a of animatedSprites(root)) a.gotoAndStop(0);
    const canvas = extractCanvas(renderer, root, new Rectangle(0, 0, SIZE, SIZE));
    // The theme's textures are its cache, kept for the board.
    root.destroy({ children: true });
    const url = canvas.toDataURL();
    cache.set(key, url);
    return url;
  };
}
