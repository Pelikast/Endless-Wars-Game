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
  const hit = textures.get(p);
  if (hit) return hit;
  const resource: unknown = p.source.resource;
  if (!(resource instanceof HTMLCanvasElement)) return null;
  const t = new Texture();
  t.source = sourceOf(resource);
  const { x, y, width, height } = p.frame;
  t.repeat.set(width / resource.width, height / resource.height);
  // Canvases are uploaded upside down (flipY): the frame's bottom is its lowest v.
  t.offset.set(x / resource.width, 1 - (y + height) / resource.height);
  textures.set(p, dress(t));
  return t;
}
