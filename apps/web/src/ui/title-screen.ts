import { t } from '../i18n/index.js';
import { LogoView } from '../brand/logo-view.js';
import { SCREEN, TitleScene, type SceneSource } from '../brand/title-scene.js';
import { esc } from './dom.js';
import { consoleStyle } from './console.js';

declare const __APP_VERSION__: string;

/** The app's version, written at build time (package.json). */
export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';

/** Keys that do not count as "a key" on their own (Alt-Tab, a screenshot...). */
const MODIFIERS = ['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'Tab', 'CapsLock', 'OS'];

export const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Touch screens without a mouse ask to touch rather than press a key. */
export const touchFirst = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;

/**
 * Device pixels per logical pixel of a `w` x `h` screen with a frame of
 * `frame` logical pixels around it: the largest whole number that fits
 * (at least 1).
 */
export function screenScale(w: number, h: number, viewW: number, viewH: number, dpr: number, frame = 8): number {
  return Math.max(1, Math.min(Math.floor((viewW * dpr) / (w + 2 * frame)), Math.floor((viewH * dpr) / (h + 2 * frame))));
}

/**
 * The title screen: one console screen (240x160 for a GBA main ROM, 256x192
 * for Dual Strike) at a whole number of device pixels per pixel, framed on the
 * night grid. The main ROM's world moves slowly behind our logo; the prompt
 * blinks in steps; any key, button, click or touch goes on to the menu (and
 * lets the browser start the music).
 */
export class TitleScreen {
  private el: HTMLElement;
  private canvas: HTMLCanvasElement;
  private scene: TitleScene;
  private logo: LogoView;
  private raf = 0;
  private start = performance.now();
  private gone = false;
  private still = reducedMotion();
  private w: number;
  private h: number;
  private band: number;

  constructor(
    private root: HTMLElement,
    platform: 'gba' | 'nds',
    source: SceneSource,
    private onGo: () => void,
  ) {
    ({ w: this.w, h: this.h, band: this.band } = SCREEN[platform]);
    root.innerHTML = '';
    this.el = document.createElement('div');
    this.el.className = 'ew ew-title';
    this.el.setAttribute('style', consoleStyle());
    this.el.setAttribute('role', 'button');
    this.el.setAttribute('tabindex', '0');
    const prompt = touchFirst() ? t('title.touch') : t('title.press');
    this.el.setAttribute('aria-label', `Endless Wars. ${prompt}`);
    this.el.innerHTML = `<div class="ew-screen ${platform}">
      <canvas class="ew-scene" width="${this.w}" height="${this.h}" aria-hidden="true"></canvas>
      <p class="ew-press${this.still ? ' slow' : ''}" aria-hidden="true">${esc(prompt)}</p>
      <p class="ew-foot" aria-hidden="true"><span>v${esc(APP_VERSION)}</span><span>${esc(t('title.unofficial'))}</span></p>
    </div>`;
    root.appendChild(this.el);
    this.canvas = this.el.querySelector<HTMLCanvasElement>('canvas')!;
    this.scene = new TitleScene(this.canvas.getContext('2d')!, this.w, this.h, this.band, source);
    this.logo = new LogoView('title', 1000);
    this.layout();
    this.el.addEventListener('click', this.go);
    addEventListener('keydown', this.onKey);
    addEventListener('resize', this.layout);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.el.focus({ preventScroll: true });
    this.loop(performance.now());
  }

  /** A key from the shared keyboard or gamepad handlers: any key goes on. */
  key(key: string): boolean {
    if (!MODIFIERS.includes(key)) this.go();
    return true;
  }

  destroy(): void {
    this.gone = true;
    cancelAnimationFrame(this.raf);
    this.logo.destroy();
    removeEventListener('keydown', this.onKey);
    removeEventListener('resize', this.layout);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.el.remove();
  }

  private go = () => {
    if (this.gone) return;
    this.gone = true;
    this.onGo();
  };

  private onKey = (e: KeyboardEvent) => {
    if (MODIFIERS.includes(e.key) || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    this.go();
  };

  private onVisibility = () => {
    cancelAnimationFrame(this.raf);
    if (!document.hidden && !this.gone) this.loop(performance.now());
  };

  /** Whole device pixels per logical pixel, the rest of the window in the night grid around a frame. */
  private layout = () => {
    const dpr = window.devicePixelRatio || 1;
    const k = screenScale(this.w, this.h, innerWidth, innerHeight, dpr);
    const u = k / dpr;
    const screen = this.el.querySelector<HTMLElement>('.ew-screen')!;
    screen.style.setProperty('--k', `${u}px`);
    screen.style.width = `${this.w * u}px`;
    screen.style.height = `${this.h * u}px`;
  };

  private loop = (now: number) => {
    this.scene.draw(now - this.start, this.still);
    const c = this.scene;
    const ctx = this.canvas.getContext('2d')!;
    const logo = this.logo.canvas;
    // The logo, centred in the picture above the plate.
    ctx.drawImage(logo, Math.floor((c.w - logo.width) / 2), Math.max(8, Math.floor((c.h - c.band - logo.height) / 2) - 8));
    if (this.still && this.logo.settled) return;
    this.raf = requestAnimationFrame(this.loop);
  };
}
