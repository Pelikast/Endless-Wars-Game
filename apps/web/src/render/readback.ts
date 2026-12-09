import { AnimatedSprite, type Container, type Rectangle, type Renderer } from 'pixi.js';

/** Pictures turned into canvases: RGBA pixels, or what a Pixi container shows, read back through the board's renderer. */

/** A w x h canvas holding a copy of `pixels` (RGBA, row by row). */
export function rgbaCanvas(pixels: ArrayLike<number>, w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(pixels), w, h), 0, 0);
  return canvas;
}

/** What `target` shows inside `frame`, one canvas pixel per pixel. */
export function extractCanvas(renderer: Renderer, target: Container, frame: Rectangle): HTMLCanvasElement {
  const { pixels, width, height } = renderer.extract.pixels({ target, frame, resolution: 1 });
  return rgbaCanvas(pixels, width, height);
}

/** Every animated sprite under `c`, `c` included. */
export function animatedSprites(c: Container, out: AnimatedSprite[] = []): AnimatedSprite[] {
  if (c instanceof AnimatedSprite) out.push(c);
  for (const child of c.children) animatedSprites(child, out);
  return out;
}
