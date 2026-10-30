import { Sprite, Texture } from 'pixi.js';

/**
 * HD: a vignette, the edges of the view gently darkened as through a camera lens. A sprite of a
 * radial gradient stretched over the view (one textured quad, no extra rendering pass).
 */

/** Darkness reached in the corners. */
const STRENGTH = 0.38;
/** Share of the view's half-diagonal left untouched around the centre. */
const CLEAR = 0.55;

let picture: Texture | null = null;

function vignettePicture(): Texture {
  if (picture) return picture;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  // Stretched over the view, the square's circle becomes an ellipse that reaches its corners.
  paintVignette(canvas.getContext('2d')!, 256, 256);
  picture = Texture.from(canvas);
  return picture;
}

/** The vignette over a view of w x h (CSS pixels); `place` it again when the view changes size. */
export class Vignette {
  readonly view = new Sprite(vignettePicture());

  place(w: number, h: number): void {
    this.view.position.set(0, 0);
    this.view.width = w;
    this.view.height = h;
  }
}

/** The vignette painted on a 2D canvas (the battle screen) over w x h pixels from (0, 0): darkest in the corners. */
export function paintVignette(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const r = Math.hypot(w, h) / 2;
  const grad = ctx.createRadialGradient(w / 2, h / 2, r * CLEAR, w / 2, h / 2, r);
  grad.addColorStop(0, 'rgba(8, 8, 24, 0)');
  grad.addColorStop(0.6, `rgba(8, 8, 24, ${STRENGTH * 0.45})`);
  grad.addColorStop(1, `rgba(8, 8, 24, ${STRENGTH})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
}
