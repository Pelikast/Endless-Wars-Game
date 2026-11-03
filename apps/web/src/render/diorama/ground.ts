import { Sprite, type Container } from 'pixi.js';
import type { GameState, TerrainId } from '@awm/engine';
import { mayShowWater, TILE_PX } from './relief.js';
import { shadowTest, type DrawnShadows } from '../drawn-shadow.js';

/**
 * The ground's picture: the theme's ground blocks (and flat buildings) as the flat board lays
 * them, copied pixel for pixel into one canvas of `TILE_PX` pixels per tile, and the pixels of
 * it that show water.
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

/** A colour of the picture as one number. */
const rgbAt = (d: Uint8ClampedArray, o: number) => (d[o]! << 16) | (d[o + 1]! << 8) | d[o + 2]!;

/**
 * Per ground pixel, 1 where it shows water: on tiles that may show it, the colours of the open
 * sea and of rivers that the dry land never uses (a coast's sand and grass stay dry, so do a
 * bridge's planks and a reef's rocks).
 */
export function waterPixels(atlas: HTMLCanvasElement, s: Pick<GameState, 'width' | 'height' | 'tiles'>): Uint8Array {
  const { width: w, height: h } = s;
  const pxW = w * TILE_PX;
  const d = atlas.getContext('2d')!.getImageData(0, 0, pxW, h * TILE_PX).data;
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
  const out = new Uint8Array(pxW * h * TILE_PX);
  for (let ty = 0; ty < h; ty++) {
    for (let tx = 0; tx < w; tx++) {
      if (mayShowWater(terrain(tx, ty)!)) eachPixel(tx, ty, (rgb, i) => (out[i] = wet.has(rgb) ? 1 : 0));
    }
  }
  return out;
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
