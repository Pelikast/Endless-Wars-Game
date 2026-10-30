import { CanvasSource, Texture } from 'pixi.js';
import { upscale, type UpscaleFactor } from '../../rom/upscale.js';
import { enlargeLater } from './enlarger.js';

/**
 * The games' pictures as textures, in the graphics mode chosen in Options. Classic: the pixels
 * as they are, scaled by whole steps without smoothing. HD: each picture enlarged once by our
 * upscaler (`rom/upscale.ts`) and filtered, with the texture's `resolution` set to the factor so
 * it keeps the size in game pixels its users expect (they place and scale it the same way).
 */

/** 0: classic; otherwise the HD enlargement factor. */
let factor: UpscaleFactor | 0 = 0;
/** Caches of pictures made in the current mode, emptied when it changes. */
const caches: Map<unknown, unknown>[] = [];

/** The HD factor for a screen: ×4 (a 16-pixel tile drawn 48 to 96 device pixels wide, the usual zoom), ×6 on large high-density screens. */
export function hdFactorFor(dpr: number, cssWidth: number, cssHeight: number): UpscaleFactor {
  return dpr >= 2 && Math.min(cssWidth, cssHeight) * dpr >= 1600 ? 6 : 4;
}

/** Switches the mode (0: classic); the pictures made for the other one are dropped. */
export function setHdFactor(next: UpscaleFactor | 0): void {
  if (next === factor) return;
  factor = next;
  for (const c of caches) c.clear();
}

/** The HD factor in use, 0 in classic mode. */
export const hdFactor = (): UpscaleFactor | 0 => factor;

/** A cache of pictures that empties itself when the graphics mode changes. */
export function pictureCache<K, V>(): Map<K, V> {
  const cache = new Map<K, V>();
  caches.push(cache as Map<unknown, unknown>);
  return cache;
}

/** RGBA pixels of a picture. */
export interface Pixels {
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
  /** HD: the pixels hold this many of the picture's surroundings on each side (see `upscale`); the texture is the inside. */
  inset?: number;
}

function canvasOf({ pixels, width, height }: Pixels): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
  return canvas;
}

/**
 * The pixels of a canvas, read through a copy made for reading (the canvas's own context may be
 * read again by its maker: the browser warns about repeated reads of a drawing context).
 */
function pixelsOf(canvas: HTMLCanvasElement): Pixels {
  const { width, height } = canvas;
  if (!width || !height) return { pixels: new Uint8ClampedArray(0), width, height };
  const copy = document.createElement('canvas');
  copy.width = width;
  copy.height = height;
  const g = copy.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(canvas, 0, 0);
  return { pixels: g.getImageData(0, 0, width, height).data, width, height };
}

/** The picture (without its surroundings) enlarged `factor` times (HD), as a canvas `factor` times larger. */
function enlarged(picture: Pixels, n: UpscaleFactor): HTMLCanvasElement {
  const inset = picture.inset ?? 0;
  return canvasOf({ pixels: upscale(picture.pixels, picture.width, picture.height, n, inset), width: (picture.width - 2 * inset) * n, height: (picture.height - 2 * inset) * n });
}

/** A game picture as a texture of its size in game pixels, drawn in the current mode. */
export function pixelTexture(picture: HTMLCanvasElement | Pixels): Texture {
  const n = factor;
  if (!n || !picture.width || !picture.height) {
    const t = Texture.from(picture instanceof HTMLCanvasElement ? picture : canvasOf(picture));
    t.source.scaleMode = 'nearest';
    return t;
  }
  const big = enlarged(picture instanceof HTMLCanvasElement ? pixelsOf(picture) : picture, n);
  // Mipmaps: a board zoomed out shows a 64-pixel tile on 16 device pixels without shimmering.
  return new Texture({ source: new CanvasSource({ resource: big, resolution: n, scaleMode: 'linear', autoGenerateMipmaps: true }) });
}

/**
 * For pictures drawn on 2D canvases or shown as canvases (battle screen, dialogue faces): the
 * canvas itself in classic mode, its HD enlargement otherwise, classed `hd` (smoothed, not
 * pixelated, when the page scales it); the caller draws or shows it at the original size.
 */
export function hdCanvas(canvas: HTMLCanvasElement): HTMLCanvasElement {
  if (!factor || !canvas.width || !canvas.height) return canvas;
  const big = enlarged(pixelsOf(canvas), factor);
  big.classList.add('hd');
  return big;
}

/**
 * HD: a picture enlarged off the main thread (`enlarger.ts`), as a canvas classed `hd`; null in
 * classic mode. `picture`: its canvas, or its pixels when the caller has them (no read back).
 */
export async function hdCanvasLater(picture: HTMLCanvasElement | Pixels): Promise<HTMLCanvasElement | null> {
  const n = factor;
  if (!n || !picture.width || !picture.height) return null;
  const { pixels, width, height } = picture instanceof HTMLCanvasElement ? pixelsOf(picture) : picture;
  const big = canvasOf({ pixels: await enlargeLater(new Uint8ClampedArray(pixels), width, height, n), width: width * n, height: height * n });
  big.classList.add('hd');
  return big;
}
