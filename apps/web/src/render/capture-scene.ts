import { pixelCanvas, UI } from '../brand/pixels.js';
import type { CapturePictures, Placed } from './capture/pictures.js';
import { animationCell, captureFrames, type CaptureFrame, type CaptureSound, type CaptureSpec } from './capture/timeline.js';

const FRAME_MS = 1000 / 60;
/** The drawing area, in Dual Strike pixels, and where the sprites' position sits in it (the tile's bottom centre). */
const W = 64;
const H = 96;
const AX = 32;
const AY = 96;
/** `Oam_PutSmallNumber`: the ones digit's top left from the position, each further digit 7 pixels to its left. */
const DIGITS_Y = -12;
const DIGIT_STEP = 7;

/** Where to draw: the tile's bottom centre on the stage (CSS pixels) and the board's device pixels per tile. */
export interface CaptureAnchor {
  x: number;
  y: number;
  tileDev: number;
}

/**
 * A capture over the map, at the property (Dual Strike's `Capture_StartDisplay`): the soldier
 * jumps three times, the points go up, the property changes colour. A tap skips it.
 */
export class CaptureScene {
  readonly el: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly frames: CaptureFrame[];
  private readonly max: number;
  private frame = 0;
  private acc = 0;
  done = false;

  constructor(
    spec: CaptureSpec,
    private readonly pictures: CapturePictures,
    private readonly anchor: () => CaptureAnchor,
    private readonly onSound: (s: CaptureSound) => void,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'capture-scene';
    this.canvas = document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    this.el.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.ctx.imageSmoothingEnabled = false;
    this.frames = captureFrames(spec);
    this.max = spec.max;
    this.draw();
  }

  update(dtMs: number): void {
    if (this.done) return;
    this.place();
    if (this.frame === 0 && this.acc === 0) this.sound();
    this.acc += dtMs;
    let stepped = false;
    while (this.acc >= FRAME_MS && !this.done) {
      this.acc -= FRAME_MS;
      this.frame++;
      stepped = true;
      if (this.frame >= this.frames.length) this.done = true;
      else this.sound();
    }
    if (stepped && !this.done) this.draw();
  }

  skip(): void {
    this.done = true;
  }

  private sound(): void {
    for (const s of this.frames[this.frame]?.sounds ?? []) this.onSound(s);
  }

  /** A whole number of device pixels per game pixel, near the board's (16 game pixels a tile), kept on the stage. */
  private place(): void {
    const a = this.anchor();
    const dpr = window.devicePixelRatio || 1;
    const fit = Math.floor(Math.min((this.el.clientWidth * dpr) / W, (this.el.clientHeight * dpr) / H));
    const k = Math.max(1, Math.min(fit, Math.round(a.tileDev / 16)));
    const w = (W * k) / dpr;
    const h = (H * k) / dpr;
    const snap = (v: number) => Math.round(v * dpr) / dpr;
    const left = Math.max(0, Math.min(this.el.clientWidth - w, a.x - (AX * k) / dpr));
    const top = Math.max(0, Math.min(this.el.clientHeight - h, a.y - (AY * k) / dpr));
    const s = this.canvas.style;
    s.width = `${w}px`;
    s.height = `${h}px`;
    s.left = `${snap(left)}px`;
    s.top = `${snap(top)}px`;
  }

  /** `CapturePicture_Draw`, then the banner (`CaptureDone_Draw`). */
  private draw(): void {
    const f = this.frames[this.frame];
    if (!f) return;
    const g = this.ctx;
    const p = this.pictures;
    g.clearRect(0, 0, W, H);
    put(g, p.card, AX, AY);
    const top = AY - 16 + f.shake;
    // Squashed to (max - points) / max about its centre; a scale of 0 is the game's 2 / 256.
    const scale = Math.trunc(((this.max - f.points) * 256) / this.max) || 2;
    const drop = Math.trunc(((256 - scale) * 16) / 256);
    const prop = f.taken ? p.after : p.before;
    const { width: pw, height: ph } = prop.image;
    const shown = Math.max(1, Math.round((ph * scale) / 256));
    const centre = top + drop + prop.y + ph / 2;
    g.drawImage(prop.image, 0, 0, pw, ph, AX + prop.x, Math.round(centre - shown / 2), pw, shown);
    const steps = p.soldier.animations[f.animation] ?? p.soldier.animations[0] ?? [];
    const soldier = p.soldier.frames[animationCell(steps, f.since)];
    if (soldier) put(g, soldier, AX, top - Math.round((40 * (this.max - f.points)) / this.max));
    let value = this.max - f.points;
    for (let x = AX; ; x -= DIGIT_STEP) {
      const d = digits()[value % 10];
      if (d) g.drawImage(d, x, AY + DIGITS_Y);
      value = Math.floor(value / 10);
      if (!value) break;
    }
    if (f.banner !== null && f.banner > 0) {
      const b = p.banner;
      const { width: bw, height: bh } = b.image;
      const cx = AX + b.x + bw / 2;
      const cy = AY - 16 + b.y + bh / 2;
      g.drawImage(b.image, Math.round(cx - (bw * f.banner) / 2), Math.round(cy - (bh * f.banner) / 2), Math.round(bw * f.banner), Math.round(bh * f.banner));
    }
  }
}

function put(g: CanvasRenderingContext2D, p: Placed, x: number, y: number): void {
  g.drawImage(p.image, x + p.x, y + p.y);
}

/** Our digits (the game's small number tiles are not read), 7x9 with their outline. */
const DIGIT_ROWS = [
  ['.www.', 'w...w', 'w..ww', 'w.w.w', 'ww..w', 'w...w', '.www.'],
  ['..w..', '.ww..', '..w..', '..w..', '..w..', '..w..', '.www.'],
  ['.www.', 'w...w', '....w', '...w.', '..w..', '.w...', 'wwwww'],
  ['.www.', 'w...w', '....w', '..ww.', '....w', 'w...w', '.www.'],
  ['...w.', '..ww.', '.w.w.', 'w..w.', 'wwwww', '...w.', '...w.'],
  ['wwwww', 'w....', 'wwww.', '....w', '....w', 'w...w', '.www.'],
  ['..ww.', '.w...', 'w....', 'wwww.', 'w...w', 'w...w', '.www.'],
  ['wwwww', '....w', '...w.', '..w..', '.w...', '.w...', '.w...'],
  ['.www.', 'w...w', 'w...w', '.www.', 'w...w', 'w...w', '.www.'],
  ['.www.', 'w...w', 'w...w', '.wwww', '....w', '...w.', '.ww..'],
];

/** Each digit in white with a 1-pixel ink outline round it. */
function outlined(rows: string[]): string[] {
  const at = (x: number, y: number) => rows[y - 1]?.[x - 1] === 'w';
  return Array.from({ length: rows.length + 2 }, (_, y) =>
    Array.from({ length: (rows[0]?.length ?? 0) + 2 }, (_, x) => {
      if (at(x, y)) return 'w';
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (at(x + dx, y + dy)) return 'k';
      return '.';
    }).join(''),
  );
}

let digitPictures: HTMLCanvasElement[] | null = null;
/** The digits' pictures, made the first time a capture shows. */
const digits = () => (digitPictures ??= DIGIT_ROWS.map((r) => pixelCanvas(outlined(r), { w: '#f8f8f8', k: UI.ink })));
