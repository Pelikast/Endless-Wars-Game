import { buildLogo, LOGO_PALETTE, spriteRgba, type LogoKind, type Sprite } from './logo.js';

const sprites = new Map<LogoKind, Sprite>();
const sprite = (kind: LogoKind) => sprites.get(kind) ?? sprites.set(kind, buildLogo(kind)).get(kind)!;

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Steps of the animations, 12 a second. */
const STEP_MS = 83;
/** The shine's colours: the highlight of the steel and of the brass. */
const rgbOf = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const SHINE_STEEL = rgbOf(LOGO_PALETTE[3]);
const SHINE_BRASS = rgbOf(LOGO_PALETTE[9]);

/**
 * The logo on a canvas at an integer number of device pixels per logo pixel
 * (crisp on any screen), with its entrance (revealed by 4-pixel columns) and a
 * diagonal shine crossing the letters every few seconds, both stepped at 12 fps.
 */
export class LogoView {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private base: ImageData;
  private s: Sprite;
  private raf = 0;
  private timer = 0;
  private start = 0;
  /** Step of the running phase last drawn: a step's picture is drawn once, on its first frame. */
  private shown = Number.NaN;
  /** `still`: between the entrance and the first shine, or for good when not animated. */
  private phase: 'enter' | 'shine' | 'still' = 'still';
  private readonly animated: boolean;
  private steel = new Set([3, 4, 5, 6]);

  constructor(
    kind: LogoKind,
    /** Widest the logo may be, in CSS pixels. */
    private maxWidth: number,
    animate = true,
  ) {
    this.s = sprite(kind);
    this.canvas = document.createElement('canvas');
    this.canvas.className = `logo logo-${kind}`;
    this.canvas.width = this.s.w;
    this.canvas.height = this.s.h;
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'Endless Wars');
    this.ctx = this.canvas.getContext('2d')!;
    this.base = new ImageData(spriteRgba(this.s), this.s.w, this.s.h);
    this.fit(maxWidth);
    this.animated = animate && !reducedMotion();
    if (this.animated) {
      this.phase = 'enter';
      this.start = performance.now();
      this.raf = requestAnimationFrame(this.frame);
    } else this.ctx.putImageData(this.base, 0, 0);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  /** Largest whole number of device pixels per logo pixel that fits `maxWidth` CSS pixels (at least 1). */
  fit(maxWidth = this.maxWidth): void {
    this.maxWidth = maxWidth;
    const dpr = window.devicePixelRatio || 1;
    const k = Math.max(1, Math.floor((maxWidth * dpr) / this.s.w));
    this.canvas.style.width = `${(this.s.w * k) / dpr}px`;
    this.canvas.style.height = `${(this.s.h * k) / dpr}px`;
  }

  /** True once the entrance is over (reduced motion: at once). */
  get settled(): boolean {
    return this.phase !== 'enter';
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    clearTimeout(this.timer);
    document.removeEventListener('visibilitychange', this.onVisibility);
  }

  /** Hidden page: nothing runs. Back in view: an interrupted entrance ends at once, the shines resume. */
  private onVisibility = () => {
    if (document.hidden) {
      cancelAnimationFrame(this.raf);
      clearTimeout(this.timer);
    } else if (this.phase === 'enter') this.raf = requestAnimationFrame(this.frame);
    else if (this.animated) this.queueShine(1500);
  };

  private queueShine(delay: number): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.phase = 'shine';
      this.start = performance.now();
      this.shown = Number.NaN;
      this.raf = requestAnimationFrame(this.frame);
    }, delay);
  }

  private frame = (now: number) => {
    const step = Math.floor((now - this.start) / STEP_MS);
    if (step === this.shown) {
      this.raf = requestAnimationFrame(this.frame);
      return;
    }
    this.shown = step;
    const { w, h } = this.s;
    if (this.phase === 'enter') {
      const shown = (step + 1) * 4;
      this.ctx.clearRect(0, 0, w, h);
      this.ctx.putImageData(this.base, 0, 0, 0, 0, Math.min(w, shown), h);
      if (shown >= w) {
        this.phase = 'still';
        this.queueShine(1200);
        return;
      }
    } else if (this.phase === 'shine') {
      // A band 3 pixels wide on the diagonal, 6 pixels further each step.
      const p = step * 6 - h;
      const img = new ImageData(new Uint8ClampedArray(this.base.data), w, h);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const d = x - (h - y) - p;
          const i = y * w + x;
          if (d < 0 || d > 2 || !this.s.face[i]) continue;
          const c = this.steel.has(this.s.px[i]!) ? SHINE_STEEL : SHINE_BRASS;
          img.data[i * 4] = c[0];
          img.data[i * 4 + 1] = c[1];
          img.data[i * 4 + 2] = c[2];
        }
      this.ctx.putImageData(img, 0, 0);
      if (p > w) {
        this.ctx.putImageData(this.base, 0, 0);
        this.queueShine(5000);
        return;
      }
    }
    this.raf = requestAnimationFrame(this.frame);
  };
}
