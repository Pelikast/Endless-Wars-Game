import { AnimatedSprite, Container, Rectangle, type Renderer } from 'pixi.js';
import type { Unit, UnitTypeId } from '@awm/engine';
import type { BoardTheme } from './theme.js';

/** Pixels of a unit's picture: the GBA tiles' own size, as on the board at its smallest. */
const SIZE = 16;

/** A unit as the interface pictures it: whole, resting, facing left. */
function restingUnit(type: UnitTypeId): Unit {
  return { id: 0, type, owner: 0, x: 0, y: 0, hp: 100, fuel: 0, ammo: 0, done: false, dived: false, capture: 0, cargo: [], carriedBy: null, paralysed: false };
}

/** Every animated sprite under `c`, stopped on its first frame. */
function stopAnimations(c: Container): void {
  if (c instanceof AnimatedSprite) c.gotoAndStop(0);
  for (const child of c.children) stopAnimations(child);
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
    root.addChild(theme.unit(restingUnit(type), { army, shownHp: 10, done: false, dived: false, capturing: false, loaded: false, faceRight: false }, SIZE));
    stopAnimations(root);
    const { pixels, width, height } = renderer.extract.pixels({ target: root, frame: new Rectangle(0, 0, SIZE, SIZE), resolution: 1 });
    // The theme's textures are its cache, kept for the board.
    root.destroy({ children: true });
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
    const url = canvas.toDataURL();
    cache.set(key, url);
    return url;
  };
}
