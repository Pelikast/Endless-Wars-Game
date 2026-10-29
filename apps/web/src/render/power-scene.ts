import { cutinAt, totalFrames, type CutinFrame, type PowerKind } from './power/timeline.js';
import { H, W, type CutinPictures } from './power/pictures.js';

const FRAME_MS = 1000 / 60;
/** Where the CO rests (`Sprite_QueueCoPortrait` at x = 184, its picture 144 pixels wide) and the letters' top. */
const CO_LEFT = 112;
const LETTERS_TOP = 80;

/**
 * The cut-in shown when a CO's power goes off, over the whole stage: the map fades out, the
 * game's screen plays (`timeline.ts`), the map fades back. A tap skips it, like the battle screen.
 */
export class PowerScene {
  readonly el: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  /** The burst whitened by the flash, redrawn on the frames that change it. */
  private readonly flash: HTMLCanvasElement;
  private readonly frames: number;
  private frame = 0;
  private acc = 0;
  private scale = 0;
  done = false;

  constructor(
    private readonly kind: PowerKind,
    private readonly pictures: CutinPictures,
    /** Sound effect per letter popping in (the Super's). */
    private readonly onLetter: () => void = () => {},
  ) {
    this.el = document.createElement('div');
    this.el.className = 'power-scene';
    this.canvas = document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    this.el.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.ctx.imageSmoothingEnabled = false;
    this.flash = document.createElement('canvas');
    this.flash.width = W;
    this.flash.height = H;
    this.frames = totalFrames(kind, pictures.letters.length);
    this.draw();
  }

  update(dtMs: number): void {
    if (this.done) return;
    this.fit();
    this.acc += dtMs;
    let stepped = false;
    while (this.acc >= FRAME_MS && !this.done) {
      this.acc -= FRAME_MS;
      this.frame++;
      stepped = true;
      if (this.frame >= this.frames) this.done = true;
      const f = cutinAt(this.kind, this.pictures.letters.length, this.frame);
      for (let i = 0; i < (f?.popped ?? 0); i++) this.onLetter();
    }
    if (stepped && !this.done) this.draw();
  }

  skip(): void {
    this.done = true;
  }

  /** The largest whole scale of the 256x192 screen that fits the stage, counted in device pixels. */
  private fit(): void {
    const dpr = window.devicePixelRatio || 1;
    const scale = Math.max(1, Math.floor(Math.min((this.el.clientWidth * dpr) / W, (this.el.clientHeight * dpr) / H)));
    if (scale === this.scale) return;
    this.scale = scale;
    this.canvas.style.width = `${(W * scale) / dpr}px`;
    this.canvas.style.height = `${(H * scale) / dpr}px`;
  }

  private draw(): void {
    const f = cutinAt(this.kind, this.pictures.letters.length, this.frame);
    if (!f) return;
    const veil = f.veil.white ? '248, 248, 248' : '0, 0, 0';
    // Beyond the screen: the map under the veil while it shows, else the veil's colour.
    this.el.style.background = f.map ? `rgba(${veil}, ${f.veil.amount})` : `rgb(${veil})`;
    const g = this.ctx;
    g.clearRect(0, 0, W, H);
    if (!f.map) this.drawScreen(f);
    if (f.veil.amount > 0 && !f.map) {
      g.fillStyle = `rgba(${veil}, ${f.veil.amount})`;
      g.fillRect(0, 0, W, H);
    }
  }

  private drawScreen(f: CutinFrame): void {
    const g = this.ctx;
    const p = this.pictures;
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    g.globalAlpha = f.backdrop;
    scrolled(g, p.backdrop, (f.scrolled * 24) % W);
    g.globalAlpha = 1;
    if (p.bubbles && this.kind === 'superPower') scrolled(g, p.bubbles, (f.scrolled * 12) % W);
    if (p.co && f.co) {
      g.globalAlpha = f.co.alpha;
      g.drawImage(p.co, CO_LEFT + f.co.slide, H - p.co.height);
      g.globalAlpha = 1;
    }
    // The Super centres its name (BreakText_GetCentredX); the CO Power's starts at the left.
    const left = this.kind === 'superPower' ? (W - p.width) >> 1 : 0;
    for (const l of f.letters) {
      const cell = p.letters[l.index];
      if (!cell?.glyph) continue;
      const { width: w, height: h } = cell.glyph;
      const cx = left + cell.x + w / 2;
      const cy = LETTERS_TOP + h / 2;
      g.drawImage(cell.glyph, Math.round(cx - (w * l.scale) / 2), Math.round(cy - (h * l.scale) / 2), Math.round(w * l.scale), Math.round(h * l.scale));
    }
    if (p.burst && f.burst) {
      const fl = this.flash.getContext('2d')!;
      fl.clearRect(0, 0, W, H);
      fl.drawImage(p.burst, 0, 0);
      fl.globalCompositeOperation = 'source-atop';
      fl.fillStyle = `rgba(248, 248, 248, ${f.burst.white})`;
      fl.fillRect(0, 0, W, H);
      fl.globalCompositeOperation = 'source-over';
      g.globalAlpha = f.burst.alpha;
      g.drawImage(this.flash, 0, 0);
      g.globalAlpha = 1;
    }
  }
}

/** A layer scrolled `x` pixels to the left, wrapping round like a 256-pixel background. */
function scrolled(g: CanvasRenderingContext2D, layer: HTMLCanvasElement, x: number): void {
  g.drawImage(layer, -x, 0);
  g.drawImage(layer, W - x, 0);
}
