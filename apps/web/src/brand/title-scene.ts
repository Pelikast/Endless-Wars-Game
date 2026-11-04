import type { MapPicture } from '../render/map-picture.js';
import { UI } from './pixels.js';

/** What the scene is drawn from: a mission map of the player's ROMs drawn by the board's theme, else our night grid. */
export type SceneSource = { kind: 'map'; picture: MapPicture } | { kind: 'none' };

function canvasOf(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  return [c, ctx];
}

/**
 * Our own clouds (original drawings, light from the top left): a lit top, a
 * base and a shaded bottom in 15-bit colours, built from overlapping discs.
 */
function cloud(w: number, h: number, seed: number): HTMLCanvasElement {
  const [c, ctx] = canvasOf(w, h);
  const img = ctx.createImageData(w, h);
  let r = seed;
  const rand = () => ((r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const discs: [number, number, number][] = [];
  const n = 3 + Math.floor(rand() * 3);
  for (let k = 0; k < n; k++) {
    const rad = Math.round(h * (0.28 + rand() * 0.18));
    discs.push([Math.round(rad + rand() * (w - 2 * rad)), h - rad - 1 - Math.round(rand() * (h - 2 * rad - 2) * 0.6), rad]);
  }
  const inside = (x: number, y: number) => discs.some(([cx, cy, rad]) => (x - cx) ** 2 + (y - cy) ** 2 <= rad * rad);
  const [hi, base, lo] = [[248, 248, 240], [216, 224, 240], [168, 184, 216]];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!inside(x, y)) continue;
      // Lit where the pixel up-left is open; shaded where the pixel down-right is, or near the flat bottom.
      const col = !inside(x - 1, y - 2) ? hi : !inside(x + 2, y + 2) || y >= h - 3 ? lo : base;
      const i = (y * w + x) * 4;
      img.data.set([...col!, 255], i);
    }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** The cloud's shadow on the ground: the same outline, in a translucent night blue. */
function shadowOf(cl: HTMLCanvasElement): HTMLCanvasElement {
  const [c, ctx] = canvasOf(cl.width, cl.height);
  ctx.drawImage(cl, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = 'rgba(24, 24, 72, 0.28)';
  ctx.fillRect(0, 0, c.width, c.height);
  return c;
}

/** Offsets of the copies of a `size`-pixel picture covering `span` pixels, scrolled at `speed` pixels a second. */
function tiles(t: number, size: number, span: number, speed: number): number[] {
  const first = -(Math.floor((t / 1000) * speed) % size);
  const out: number[] = [];
  for (let o = first; o < span; o += size) out.push(o);
  return out;
}

/**
 * The title screen's moving picture at its logical size: the map scrolled
 * slowly (a few pixels a second, whole pixels) and repeated as a mosaic over
 * the whole screen, its units' idle animation, clouds and their shadows
 * drifting over it, then the plate at the bottom. `still` (reduced motion):
 * the same picture without movement.
 */
export class TitleScene {
  private picture: MapPicture | null = null;
  /** Clouds drifting right; `y` is a fraction of the picture's height, so they spread over any screen. */
  private clouds: { c: HTMLCanvasElement; s: HTMLCanvasElement; x: number; y: number; speed: number }[] = [];
  private grid: CanvasPattern | null = null;

  /** Logical size of the screen and height of the plate at its bottom, set by `resize`. */
  private w = 1;
  private h = 1;
  private band = 0;

  constructor(
    private ctx: CanvasRenderingContext2D,
    source: SceneSource,
  ) {
    if (source.kind === 'map') {
      this.picture = source.picture;
      this.clouds = [0, 1, 2].map((k) => {
        const c = cloud(48 + k * 16, 20 + k * 4, 7 + k * 31);
        return { c, s: shadowOf(c), x: k * 110, y: 0.05 + k * 0.27, speed: 5 + k * 2 };
      });
    }
    // Our night grid, every 16 pixels (the import screen's background), where nothing else is drawn.
    const [p, pc] = canvasOf(16, 16);
    pc.fillStyle = UI.night;
    pc.fillRect(0, 0, 16, 16);
    pc.fillStyle = UI.nightLine;
    pc.fillRect(0, 0, 16, 1);
    pc.fillRect(0, 0, 1, 16);
    this.grid = ctx.createPattern(p, 'repeat');
  }

  /** The screen's new logical size (its canvas was resized, which resets the context) and plate height. */
  resize(w: number, h: number, band: number): void {
    this.w = w;
    this.h = h;
    this.band = band;
    this.ctx.imageSmoothingEnabled = false;
  }

  /** Draws the scene at `t` milliseconds. */
  draw(t: number, still = false): void {
    const { ctx, w, h } = this;
    const view = h - this.band;
    ctx.fillStyle = this.grid ?? UI.night;
    ctx.fillRect(0, 0, w, h);
    const time = still ? 0 : Math.max(0, t);
    const p = this.picture;
    const picture = p?.frames[Math.floor(time / p.frameMs) % p.frames.length];
    if (picture) {
      const xs = tiles(time, picture.width, w, 6);
      const ys = tiles(time, picture.height, view, 3);
      for (const oy of ys) for (const ox of xs) ctx.drawImage(picture, ox, oy);
    }
    for (const cl of this.clouds) {
      const span = w + cl.c.width + 40;
      const x = Math.floor((cl.x + (time / 1000) * cl.speed) % span) - cl.c.width;
      ctx.drawImage(cl.s, x + 10, Math.floor(cl.y * view) + 26);
    }
    for (const cl of this.clouds) {
      const span = w + cl.c.width + 40;
      const x = Math.floor((cl.x + (time / 1000) * cl.speed) % span) - cl.c.width;
      ctx.drawImage(cl.c, x, Math.floor(cl.y * view));
    }
    // The plate: ink edge, lit steel rim, groove, plate.
    ctx.fillStyle = UI.ink;
    ctx.fillRect(0, view - 1, w, 1);
    ctx.fillStyle = UI.steelHi;
    ctx.fillRect(0, view, w, 1);
    ctx.fillStyle = UI.steel;
    ctx.fillRect(0, view + 1, w, 1);
    ctx.fillStyle = UI.steelLo;
    ctx.fillRect(0, view + 2, w, 1);
    ctx.fillStyle = UI.plate;
    ctx.fillRect(0, view + 3, w, h - view - 3);
  }
}
