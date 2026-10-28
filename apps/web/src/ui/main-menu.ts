import { t } from '../i18n/index.js';
import { LogoView } from '../brand/logo-view.js';
import { SCREEN, TitleScene, type SceneSource } from '../brand/title-scene.js';
import type { MenuEntry } from './boot.js';
import { esc } from './dom.js';
import { consoleStyle } from './console.js';
import { hintsHtml } from './page.js';
import { APP_VERSION, reducedMotion, screenScale } from './title-screen.js';

/** The hints line at the bottom of the screen, in logical pixels. */
const BAND = 16;
/** Dual Strike's wallpaper has its caption from this line down: our plate covers it, as on the title. */
const CAPTION = 136;
/** One entry of the menu window, in logical pixels (a 16-pixel touch row at x1 already makes 32 CSS pixels on phones). */
const ROW = 16;

/** A phone held upright: the menu turns its logical screen on its side. */
const isTall = () => innerHeight > innerWidth * 1.2;

/**
 * The main menu: the title's console screen goes on (the main ROM's world
 * still moving behind), with our small logo at the top right, a window of
 * entries on the left and the hints band at the bottom. Up / down move the
 * brass cursor (wrapping), A / Enter opens, B / Escape goes back to the title;
 * mouse and touch pick an entry directly.
 */
export class MainMenu {
  private el: HTMLElement;
  private canvas: HTMLCanvasElement;
  private scene: TitleScene;
  private logo: LogoView;
  private raf = 0;
  private start = performance.now();
  private still = reducedMotion();
  private gone = false;
  private w: number;
  private h: number;
  private index = 0;
  private tall: boolean;

  constructor(
    root: HTMLElement,
    platform: 'gba' | 'nds',
    source: SceneSource,
    private entries: MenuEntry[],
    private hooks: { pick(e: MenuEntry): void; back(): void; sound(use: string): void; turned?(e: MenuEntry): void },
    focus: MenuEntry | null = null,
  ) {
    ({ w: this.w, h: this.h } = SCREEN[platform]);
    // A phone held upright: the same screen turned on its side (more room for the window, bigger pixels).
    const tall = (this.tall = isTall());
    if (tall) [this.w, this.h] = [this.h, this.w];
    this.index = Math.max(0, focus ? entries.indexOf(focus) : 0);
    root.innerHTML = '';
    this.el = document.createElement('div');
    this.el.className = 'ew ew-title ew-menu';
    this.el.setAttribute('style', consoleStyle());
    const items = entries
      .map((e, i) => `<li><button class="ew-item" data-entry="${e}" data-i="${i}" style="top:calc(var(--k) * ${i * ROW})">${esc(t(`mainMenu.entries.${e}`))}</button></li>`)
      .join('');
    const winH = entries.length * ROW + 16;
    const band = source.kind === 'backdrop' ? this.h - CAPTION : BAND;
    // Upright with Dual Strike's wallpaper: the window under our logo, across the plate's edge, its phrase below.
    const straddle = tall && band >= 40;
    const top = straddle ? 48 : Math.max(8, Math.floor(((tall ? this.h - BAND : this.h - band) - winH) / 16) * 8);
    const aboutTop = straddle ? top + winH + 8 : this.h - band + 8;
    this.el.innerHTML = `<div class="ew-screen ${platform}${tall ? ' tall' : ''}">
      <canvas class="ew-scene" width="${this.w}" height="${this.h}" aria-hidden="true"></canvas>
      <nav class="ew-menuwin" style="top:calc(var(--k) * ${top});height:calc(var(--k) * ${winH})" aria-label="${esc(t('mainMenu.title'))}"><ul>${items}</ul><i class="ew-cursor" aria-hidden="true"></i></nav>
      ${band >= 40 ? `<p class="ew-about" style="top:calc(var(--k) * ${aboutTop})" aria-live="polite"></p>` : ''}
      ${straddle || band < 40 || band >= 56 ? `<p class="ew-foot ew-menufoot${straddle ? '' : ' low'}" aria-hidden="true"><span>v${esc(APP_VERSION)}</span><span>${esc(t('title.unofficial'))}</span></p>` : ''}
      <p class="ew-band">${hintsHtml(['move', 'ok', 'back'])}</p>
    </div>`;
    root.appendChild(this.el);
    this.canvas = this.el.querySelector<HTMLCanvasElement>('canvas')!;
    this.scene = new TitleScene(this.canvas.getContext('2d')!, this.w, this.h, band, source);
    this.logo = new LogoView('compact', 1000, false);
    this.layout();
    this.el.addEventListener('click', this.onClick);
    this.el.addEventListener('pointermove', this.onHover);
    addEventListener('resize', this.layout);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.select(this.index, false);
    this.loop(performance.now());
  }

  /** Keyboard and gamepad (shared handlers). */
  key(key: string): boolean {
    const n = this.entries.length;
    if (key === 'ArrowDown' || key === 'ArrowRight') this.select((this.index + 1) % n);
    else if (key === 'ArrowUp' || key === 'ArrowLeft') this.select((this.index + n - 1) % n);
    else if (key === 'Home') this.select(0);
    else if (key === 'End') this.select(n - 1);
    else if (key === 'Enter' || key === ' ') this.open(this.index);
    else if (key === 'Escape' || key === 'Backspace') {
      this.hooks.sound('ui:close');
      this.hooks.back();
    }
    return true;
  }

  destroy(): void {
    this.gone = true;
    cancelAnimationFrame(this.raf);
    this.logo.destroy();
    removeEventListener('resize', this.layout);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.el.remove();
  }

  private select(i: number, sound = true): void {
    if (sound && i !== this.index) this.hooks.sound('ui:menuCursor');
    this.index = i;
    const buttons = this.el.querySelectorAll<HTMLElement>('.ew-item');
    buttons.forEach((b, k) => {
      b.classList.toggle('on', k === i);
      if (k === i) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    });
    const cursor = this.el.querySelector<HTMLElement>('.ew-cursor')!;
    cursor.style.top = `calc(var(--k) * ${i * ROW + 4})`;
    buttons[i]?.focus({ preventScroll: true });
    const about = this.el.querySelector<HTMLElement>('.ew-about');
    if (about) about.textContent = t(`mainMenu.about.${this.entries[i]}`);
  }

  private open(i: number): void {
    const entry = this.entries[i];
    if (this.gone || !entry) return;
    this.hooks.sound('ui:confirm');
    this.hooks.pick(entry);
  }

  private onClick = (e: MouseEvent) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.ew-item');
    if (!b) return;
    const i = Number(b.dataset.i);
    this.select(i, false);
    this.open(i);
  };

  private onHover = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    const b = (e.target as HTMLElement).closest<HTMLElement>('.ew-item');
    if (b && Number(b.dataset.i) !== this.index) this.select(Number(b.dataset.i));
  };

  private onVisibility = () => {
    cancelAnimationFrame(this.raf);
    if (!document.hidden && !this.gone) this.loop(performance.now());
  };

  private layout = () => {
    // The phone turned: the logical screen is chosen when the menu is made, so make it again.
    const entry = this.entries[this.index];
    if (isTall() !== this.tall && this.hooks.turned && !this.gone && entry) return this.hooks.turned(entry);
    const dpr = window.devicePixelRatio || 1;
    const u = screenScale(this.w, this.h, innerWidth, innerHeight, dpr) / dpr;
    const screen = this.el.querySelector<HTMLElement>('.ew-screen')!;
    screen.style.setProperty('--k', `${u}px`);
    screen.style.width = `${this.w * u}px`;
    screen.style.height = `${this.h * u}px`;
  };

  private loop = (now: number) => {
    this.scene.draw(now - this.start, this.still);
    const logo = this.logo.canvas;
    this.canvas.getContext('2d')!.drawImage(logo, this.w - logo.width - 8, 8);
    if (this.still) return;
    this.raf = requestAnimationFrame(this.loop);
  };
}
