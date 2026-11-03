import type { Graphics } from 'pixi.js';

/**
 * What the built-in terrain drawings paint with: a Pixi `Graphics` on the built-in board, or a
 * canvas for the ground tiles a ROM theme lacks (pictures the HD-2D board can stand up).
 */
export interface TilePen {
  rect(x: number, y: number, w: number, h: number, colour: number): void;
  roundRect(x: number, y: number, w: number, h: number, radius: number, colour: number): void;
  poly(points: readonly number[], colour: number): void;
  circle(x: number, y: number, radius: number, colour: number): void;
}

export const graphicsPen = (g: Graphics): TilePen => ({
  rect: (x, y, w, h, colour) => void g.rect(x, y, w, h).fill(colour),
  roundRect: (x, y, w, h, radius, colour) => void g.roundRect(x, y, w, h, radius).fill(colour),
  poly: (points, colour) => void g.poly([...points]).fill(colour),
  circle: (x, y, radius, colour) => void g.circle(x, y, radius).fill(colour),
});

/** A 0xRRGGBB colour as a canvas style. */
export const cssColour = (colour: number): string => `#${colour.toString(16).padStart(6, '0')}`;

export function canvasPen(ctx: CanvasRenderingContext2D): TilePen {
  const ink = (colour: number) => (ctx.fillStyle = cssColour(colour));
  return {
    rect: (x, y, w, h, colour) => {
      ink(colour);
      ctx.fillRect(x, y, w, h);
    },
    roundRect: (x, y, w, h, radius, colour) => {
      ink(colour);
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, radius);
      ctx.fill();
    },
    poly: (points, colour) => {
      ink(colour);
      ctx.beginPath();
      for (let i = 0; i + 1 < points.length; i += 2) ctx.lineTo(points[i]!, points[i + 1]!);
      ctx.closePath();
      ctx.fill();
    },
    circle: (x, y, radius, colour) => {
      ink(colour);
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    },
  };
}
