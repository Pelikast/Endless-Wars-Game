import type { Texture } from 'pixi.js';
import type { SpriteObject } from '@awm/rom';
import { tilePicture } from './battle/pictures.js';
import { pixelTexture } from './hd/textures.js';

/** Dual Strike's OBJ sprites drawn from their cell sets (`readSpriteFile`), for the board's tile effects. */

/** The box around every object of every cell set, from the sprite's position, so all frames line up. */
export function cellBounds(cells: readonly (readonly SpriteObject[])[]): { x: number; y: number; w: number; h: number } {
  const all = cells.flat();
  if (!all.length) return { x: 0, y: 0, w: 1, h: 1 };
  const x = Math.min(...all.map((o) => o.x));
  const y = Math.min(...all.map((o) => o.y));
  return { x, y, w: Math.max(...all.map((o) => o.x + o.w)) - x, h: Math.max(...all.map((o) => o.y + o.h)) - y };
}

/** A canvas as a texture in the graphics mode chosen (classic: scales by whole pixels; HD: enlarged). */
export function texture(canvas: HTMLCanvasElement): Texture {
  return pixelTexture(canvas);
}

/**
 * One cell set drawn like the OAM in the `box` of `cellBounds`: the first object on top, flips
 * applied; `palette` is one row, or the rows each object picks by its own `palette` (the first otherwise).
 */
export function cellCanvas(objects: readonly SpriteObject[], tiles: Uint8Array, palette: Uint16Array | readonly Uint16Array[], box: ReturnType<typeof cellBounds>): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = box.w;
  c.height = box.h;
  const g = c.getContext('2d')!;
  const rows = palette instanceof Uint16Array ? [palette] : palette;
  for (const o of [...objects].reverse()) {
    const colours = rows[o.palette ?? 0] ?? rows[0];
    if (!colours) continue;
    const picture = tilePicture(tiles.subarray(o.tile * 32), o.w / 8, o.h / 8, colours);
    g.save();
    g.translate(o.x - box.x + (o.hflip ? o.w : 0), o.y - box.y + (o.vflip ? o.h : 0));
    g.scale(o.hflip ? -1 : 1, o.vflip ? -1 : 1);
    g.drawImage(picture, 0, 0);
    g.restore();
  }
  return c;
}
