import { Sprite, type Container } from 'pixi.js';
import type { GameState, TerrainId } from '@awm/engine';
import { mayShowWater, TILE_PX } from './relief.js';
import { shadowTest, type DrawnShadows } from '../drawn-shadow.js';

/**
 * The ground's picture: the theme's ground blocks (and flat buildings) as the flat board lays
 * them, copied pixel for pixel into one canvas of `TILE_PX` pixels per tile, the pixels of it
 * that show water, and the glow of those that show lava.
 */

/** Paints the ground sprites of the theme's terrain `layer` (drawn at `tileSize` pixels per tile) on `atlas`. */
export function paintGround(atlas: HTMLCanvasElement, layer: Container, tileSize: number, width: number, height: number): void {
  atlas.width = width * TILE_PX;
  atlas.height = height * TILE_PX;
  const ctx = atlas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = false;
  const k = TILE_PX / tileSize;
  for (const theme of layer.children) {
    // The theme's layer: ground blocks lie below 0, as the flat board sorts them.
    for (const c of theme.children) {
      if (!(c instanceof Sprite) || c.zIndex >= 0) continue;
      const canvas: unknown = c.texture.source.resource;
      if (!(canvas instanceof HTMLCanvasElement)) continue;
      const f = c.texture.frame;
      ctx.drawImage(canvas, f.x, f.y, f.width, f.height, Math.round(c.x * k), Math.round(c.y * k), Math.round(f.width * c.scale.x * k), Math.round(f.height * c.scale.y * k));
    }
  }
}

/**
 * Whether pixel `i` of `water` (`w` wide) stands alone against at least six of its eight
 * neighbours: a few colours the shores' sand and cliffs share with the water would else
 * sprinkle it over them (and their land's colours over the water). Pixels on the map's sides stay.
 */
function isStray(water: Uint8Array, w: number, i: number): boolean {
  const x = i % w;
  if (x === 0 || x === w - 1 || i < w || i >= water.length - w) return false;
  let others = 0;
  for (const n of [i - w - 1, i - w, i - w + 1, i - 1, i + 1, i + w - 1, i + w, i + w + 1]) if (water[n] !== water[i]) others++;
  return others >= 6;
}

/** A colour of the picture as one number. */
const rgbAt = (d: Uint8ClampedArray, o: number) => (d[o]! << 16) | (d[o + 1]! << 8) | d[o + 2]!;

/** What the ground's pictures show of the sea and rivers: per pixel 1 where they show it, and whether it is lava. */
export interface Liquid {
  pixels: Uint8Array;
  /**
   * Dual Strike's wasteland landscape paints the sea and rivers as lava (its palette, `/bmap/013`):
   * the HD-2D board neither sinks it nor lays water over it, but makes it glow.
   */
  lava: boolean;
}

/** A warm colour (red well over blue): lava, never the games' water nor its foam. */
const isWarm = (rgb: number) => (rgb >> 16) - (rgb & 255) > 48;

/**
 * The ground pixels (RGBA, `TILE_PX` per tile) that show the sea or a river: on tiles that may
 * show it, the colours of the open sea and of rivers that the dry land never uses (a coast's sand
 * and grass stay dry, so do a bridge's planks and a reef's rocks); lava when most of them are warm.
 */
export function liquidPixels(d: Uint8ClampedArray, s: Pick<GameState, 'width' | 'height' | 'tiles'>): Liquid {
  const { width: w, height: h } = s;
  const pxW = w * TILE_PX;
  const terrain = (x: number, y: number): TerrainId | null => (x < 0 || y < 0 || x >= w || y >= h ? null : s.tiles[y * w + x]!.terrain);
  const wet = new Set<number>();
  const dry = new Set<number>();
  const eachPixel = (tx: number, ty: number, f: (rgb: number, o: number) => void) => {
    for (let py = ty * TILE_PX; py < (ty + 1) * TILE_PX; py++) for (let px = tx * TILE_PX; px < (tx + 1) * TILE_PX; px++) f(rgbAt(d, (py * pxW + px) * 4), py * pxW + px);
  };
  for (let ty = 0; ty < h; ty++) {
    for (let tx = 0; tx < w; tx++) {
      const t = terrain(tx, ty)!;
      // Open sea: a sea tile with only sea (or the map's edge) around it.
      const open = t === 'sea' && [-1, 0, 1].every((dy) => [-1, 0, 1].every((dx) => (terrain(tx + dx, ty + dy) ?? 'sea') === 'sea'));
      if (open || t === 'river') eachPixel(tx, ty, (rgb) => wet.add(rgb));
      else if (!mayShowWater(t)) eachPixel(tx, ty, (rgb) => dry.add(rgb));
    }
  }
  for (const rgb of dry) wet.delete(rgb);
  const found = new Uint8Array(pxW * h * TILE_PX);
  for (let ty = 0; ty < h; ty++) {
    for (let tx = 0; tx < w; tx++) {
      if (mayShowWater(terrain(tx, ty)!)) eachPixel(tx, ty, (rgb, i) => (found[i] = wet.has(rgb) ? 1 : 0));
    }
  }
  const pixels = found.slice();
  let shown = 0;
  let warm = 0;
  for (let ty = 0; ty < h; ty++) {
    for (let tx = 0; tx < w; tx++) {
      if (!mayShowWater(terrain(tx, ty)!)) continue;
      eachPixel(tx, ty, (rgb, i) => {
        if (isStray(found, pxW, i)) pixels[i] = found[i]! ^ 1;
        if (!pixels[i]) return;
        shown++;
        if (isWarm(rgb)) warm++;
      });
    }
  }
  return { pixels, lava: warm * 2 > shown };
}

/** Lava's glow: the ground picture `d` (RGBA) where `pixels` shows lava, black elsewhere, painted on `glow` (`width` x `height` pixels). */
export function paintGlow(glow: HTMLCanvasElement, d: Uint8ClampedArray, pixels: Uint8Array, width: number, height: number): void {
  glow.width = width;
  glow.height = height;
  const ctx = glow.getContext('2d')!;
  const image = ctx.createImageData(width, height);
  const out = image.data;
  for (let i = 0; i < pixels.length; i++) {
    const o = i * 4;
    if (pixels[i]) out.set(d.subarray(o, o + 3), o);
    out[o + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
}

/**
 * Paints over the ground's pixels of the `shadows` colours (the shadows the land's drawings paint on
 * the plain beside them: the diorama casts real ones), with the ground at the same place of a
 * neighbouring tile (the same plain), else the nearest other pixel of the row.
 */
export function clearDrawnShadows(atlas: HTMLCanvasElement, shadows: DrawnShadows): void {
  const shadow = shadowTest(shadows);
  const ctx = atlas.getContext('2d')!;
  const { width: w, height: h } = atlas;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const isShadow = (x: number, y: number) => {
    const o = (y * w + x) * 4;
    return shadow(d[o]!, d[o + 1]!, d[o + 2]!);
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!isShadow(x, y)) continue;
      const from = [[x - TILE_PX, y], [x + TILE_PX, y], [x, y - TILE_PX], [x, y + TILE_PX], [x - 1, y], [x, y - 1]].find(([sx, sy]) => sx! >= 0 && sy! >= 0 && sx! < w && sy! < h && !isShadow(sx!, sy!));
      if (!from) continue;
      d.copyWithin((y * w + x) * 4, (from[1]! * w + from[0]!) * 4, (from[1]! * w + from[0]!) * 4 + 4);
    }
  }
  ctx.putImageData(img, 0, 0);
}
