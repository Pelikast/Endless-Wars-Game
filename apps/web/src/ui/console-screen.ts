import { TitleScene, type SceneSource } from '../brand/title-scene.js';
import { consoleStyle } from './console.js';
import { SHORT_SIDE, ViewportWatch, type Fit, type Insets } from './viewport.js';

export const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * A console screen covering the whole window, as a game would on the
 * device: the main ROM's moving scene on a canvas at its logical size, real
 * text and buttons over it placed in logical pixels (`--k` is the CSS size of
 * one), laid out again whenever the window changes (a phone turned, an
 * installed app settling its size). Subclasses place their content in
 * `arrange` and draw over the scene in `paint`, then call `begin`.
 */
export abstract class ConsoleScreen {
  protected readonly el: HTMLElement;
  protected readonly screen: HTMLElement;
  protected readonly view: ViewportWatch;
  protected readonly still = reducedMotion();
  protected gone = false;
  private readonly canvas: HTMLCanvasElement;
  private readonly scene: TitleScene;
  private raf = 0;
  private readonly start = performance.now();

  constructor(root: HTMLElement, platform: 'gba' | 'nds', source: SceneSource, cls: string, html: string) {
    root.innerHTML = '';
    this.el = document.createElement('div');
    this.el.className = `ew ew-title ${cls}`;
    this.el.setAttribute('style', consoleStyle());
    this.el.innerHTML = `<div class="ew-screen ${platform}"><canvas class="ew-scene" aria-hidden="true"></canvas>${html}</div>`;
    root.appendChild(this.el);
    this.screen = this.el.querySelector<HTMLElement>('.ew-screen')!;
    this.canvas = this.el.querySelector<HTMLCanvasElement>('canvas')!;
    this.scene = new TitleScene(this.canvas.getContext('2d')!, source);
    this.view = new ViewportWatch(this.el, SHORT_SIDE[platform], this.resize);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  /** Lays out the content for the screen's logical size; returns the height of the plate at the bottom. */
  protected abstract arrange(fit: Fit, insets: Insets): number;

  /** Draws over the scene at `t` ms; true while something still moves (with reduced motion). */
  protected abstract paint(ctx: CanvasRenderingContext2D, t: number): boolean;

  /** Lays out and starts the animation: the last step of a subclass's constructor. */
  protected begin(): void {
    this.resize();
    this.loop(performance.now());
  }

  destroy(): void {
    this.gone = true;
    cancelAnimationFrame(this.raf);
    this.view.destroy();
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.el.remove();
  }

  private resize = () => {
    const { fit, insets } = this.view;
    const s = this.screen.style;
    s.setProperty('--k', `${fit.unit}px`);
    s.width = `${fit.w * fit.unit}px`;
    s.height = `${fit.h * fit.unit}px`;
    s.left = `${fit.left}px`;
    s.top = `${fit.top}px`;
    this.canvas.width = fit.w;
    this.canvas.height = fit.h;
    this.scene.resize(fit.w, fit.h, this.arrange(fit, insets));
    // Resizing cleared the canvas: a still screen draws again at once, a moving one on its next frame.
    if (this.still) this.frame(performance.now());
  };

  private onVisibility = () => {
    cancelAnimationFrame(this.raf);
    if (!document.hidden && !this.gone) this.loop(performance.now());
  };

  private frame(now: number): boolean {
    const t = now - this.start;
    this.scene.draw(t, this.still);
    return this.paint(this.canvas.getContext('2d')!, t);
  }

  private loop = (now: number) => {
    if (this.gone) return;
    const moving = this.frame(now);
    if (this.still && !moving) return;
    this.raf = requestAnimationFrame(this.loop);
  };
}
