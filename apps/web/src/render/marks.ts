import { Sprite, Texture } from 'pixi.js';
import { cssColour } from './tile-pen.js';

/**
 * The marks the themes draw over the terrain where the games have no picture (a property's badge,
 * a structure's block and label, its hit points, a com tower's letter on a GBA city), painted into
 * canvases and shown as sprites: the HD-2D board stands the board's pictures up as cards
 * (`diorama/cards.ts`) and never sees a vector drawing or a text, so marks drawn with those
 * vanished there. Both boards now show the very same pixels.
 */

/** The font of the board's labels. */
export const LABEL_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
/** A label's font size and outline width (pixels) for its nominal size. */
export const labelFontSize = (size: number): number => Math.max(7, Math.round(size));
export const labelOutline = (size: number): number => Math.max(2, Math.round(size / 4));

/** Board pixels a mark covers, relative to its anchor (a tile's top-left corner). */
export interface MarkBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The whole board pixels around `box`: where a mark's sprite lies, relative to its anchor. */
export function markFrame(box: MarkBox): { x: number; y: number; w: number; h: number } {
  const x = Math.floor(box.left);
  const y = Math.floor(box.top);
  return { x, y, w: Math.max(1, Math.ceil(box.right) - x), h: Math.max(1, Math.ceil(box.bottom) - y) };
}

/** Canvas pixels per board pixel: the screen's, as Pixi draws its texts. */
const density = (): number => Math.max(1, Math.ceil(globalThis.devicePixelRatio || 1));

/** Marks already painted, by key: a board redrawn after each action paints none again. */
const painted = new Map<string, Texture>();

/**
 * A mark over `box` of the tile whose top-left corner is (x, y) board pixels, `paint`ed in
 * pixels relative to that corner, as a sprite. `key` names all that the picture depends on.
 */
export function markSprite(key: string, x: number, y: number, box: MarkBox, paint: (ctx: CanvasRenderingContext2D) => void): Sprite {
  const f = markFrame(box);
  const d = density();
  const id = `${key}|${f.x},${f.y},${f.w},${f.h}@${d}`;
  let texture = painted.get(id);
  if (!texture) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(f.w * d);
    canvas.height = Math.ceil(f.h * d);
    const ctx = canvas.getContext('2d')!;
    ctx.scale(d, d);
    ctx.translate(-f.x, -f.y);
    paint(ctx);
    painted.set(id, (texture = Texture.from(canvas)));
  }
  const sprite = new Sprite(texture);
  sprite.scale.set(f.w / texture.width, f.h / texture.height);
  sprite.position.set(x + f.x, y + f.y);
  return sprite;
}

/** A rounded box in `fill`, outlined `edge` pixels wide in `edgeColour` (centred on its border, as Pixi strokes). */
export function paintBox(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, radius: number, fill: number, edge?: { width: number; colour: number }): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = cssColour(fill);
  ctx.fill();
  if (!edge) return;
  ctx.lineWidth = edge.width;
  ctx.strokeStyle = cssColour(edge.colour);
  ctx.stroke();
}

/**
 * `text` centred on (cx, cy) in bold at nominal `size`, in `fill`, outlined in `outline`: the
 * board's labels, placed as Pixi centres a text (on its line's ascent and descent).
 */
export function paintLabel(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, size: number, fill: number, outline?: number): void {
  ctx.font = `700 ${labelFontSize(size)}px ${LABEL_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  // Pixi measures a line's height on these letters (CanvasTextMetrics.METRICS_STRING and BASELINE_SYMBOL).
  const line = ctx.measureText('|ÉqÅM');
  const y = cy + (line.actualBoundingBoxAscent - line.actualBoundingBoxDescent) / 2;
  if (outline !== undefined) {
    ctx.lineWidth = labelOutline(size);
    ctx.lineJoin = 'miter';
    ctx.miterLimit = 10;
    ctx.strokeStyle = cssColour(outline);
    ctx.strokeText(text, cx, y);
  }
  ctx.fillStyle = cssColour(fill);
  ctx.fillText(text, cx, y);
}

/** The picture of a Pixi texture made from a canvas (the themes' pictures), drawn over (x, y, w, h) pixel for pixel. */
export function paintPicture(ctx: CanvasRenderingContext2D, picture: Texture, x: number, y: number, w: number, h: number): void {
  const canvas: unknown = picture.source.resource;
  if (!(canvas instanceof HTMLCanvasElement)) return;
  const f = picture.frame;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(canvas, f.x, f.y, f.width, f.height, x, y, w, h);
}
