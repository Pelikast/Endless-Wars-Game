import { LinearMipmapLinearFilter, NearestFilter, SRGBColorSpace, Texture, TextureSource } from 'three';
import type { Texture as PixiTexture } from 'pixi.js';

/**
 * The games' pictures as the diorama's textures: the very canvases the theme painted (no new
 * extraction), magnified by nearest neighbour so every pixel stays sharp. Shrunk far away they
 * are mipmapped, so distant sprites do not shimmer.
 */

const sources = new WeakMap<object, TextureSource<object>>();
const textures = new WeakMap<PixiTexture, Texture>();

/** A sharp texture of a canvas (shared by every texture cut from it). */
export function sharpTexture(canvas: HTMLCanvasElement): Texture {
  const t = new Texture();
  t.source = sourceOf(canvas);
  return dress(t);
}

function sourceOf(canvas: object): TextureSource<object> {
  let s = sources.get(canvas);
  if (!s) sources.set(canvas, (s = new TextureSource(canvas)));
  return s;
}

function dress(t: Texture): Texture {
  t.magFilter = NearestFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** The diorama's texture of one of the board's pictures (its frame in its canvas), or null when it is not a canvas. */
export function textureOf(p: PixiTexture): Texture | null {
  return cut(p, textures, (canvas) => canvas);
}

const cleaned = new WeakMap<PixiTexture, Texture>();
const cleanCanvases = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();

/** The same, without the pixels of colour `shadow` (a drawing's painted shadow, where the diorama casts a real one). */
export function textureWithout(p: PixiTexture, shadow: readonly [number, number, number]): Texture | null {
  return cut(p, cleaned, (canvas) => {
    let c = cleanCanvases.get(canvas);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = canvas.width;
    c.height = canvas.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(canvas, 0, 0);
    const img = ctx.getImageData(0, 0, c.width, c.height);
    const d = img.data;
    for (let o = 0; o < d.length; o += 4) if (d[o] === shadow[0] && d[o + 1] === shadow[1] && d[o + 2] === shadow[2]) d[o + 3] = 0;
    ctx.putImageData(img, 0, 0);
    cleanCanvases.set(canvas, c);
    return c;
  });
}

/** A texture of `p`'s frame in the canvas `from` makes of its own, kept in `cache`. */
function cut(p: PixiTexture, cache: WeakMap<PixiTexture, Texture>, from: (c: HTMLCanvasElement) => HTMLCanvasElement): Texture | null {
  const hit = cache.get(p);
  if (hit) return hit;
  const resource: unknown = p.source.resource;
  if (!(resource instanceof HTMLCanvasElement)) return null;
  const canvas = from(resource);
  const t = new Texture();
  t.source = sourceOf(canvas);
  const { x, y, width, height } = p.frame;
  t.repeat.set(width / canvas.width, height / canvas.height);
  // Canvases are uploaded upside down (flipY): the frame's bottom is its lowest v.
  t.offset.set(x / canvas.width, 1 - (y + height) / canvas.height);
  cache.set(p, dress(t));
  return t;
}
