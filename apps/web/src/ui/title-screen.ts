import { t } from '../i18n/index.js';
import { LogoView } from '../brand/logo-view.js';
import type { SceneSource } from '../brand/title-scene.js';
import { esc } from './dom.js';
import { ConsoleScreen } from './console-screen.js';
import type { Fit, Insets } from './viewport.js';

declare const __APP_VERSION__: string;
declare const __APP_BUILD__: string;

/** The app's version, written at build time (package.json). */
export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
/** The day the app was built (vite.config.ts): two builds of one version differ by it. */
export const APP_BUILD = typeof __APP_BUILD__ === 'string' ? __APP_BUILD__ : 'dev';

/** Keys that do not count as "a key" on their own (Alt-Tab, a screenshot...). */
const MODIFIERS = ['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'Tab', 'CapsLock', 'OS'];

/** Touch screens without a mouse ask to touch rather than press a key. */
const touchFirst = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;

/** Narrower than this (a phone held upright), the version and the notice take two lines. */
const NARROW = 208;

/**
 * The title screen, covering the whole window: the main ROM's world moving
 * slowly behind our logo, the prompt blinking in steps on the plate at the
 * bottom, the version and the notice under it. Any key, button, click or
 * touch goes on to the menu (and lets the browser start the music).
 */
export class TitleScreen extends ConsoleScreen {
  private logo: LogoView;
  private logoY = 0;

  constructor(
    root: HTMLElement,
    platform: 'gba' | 'nds',
    source: SceneSource,
    private onGo: () => void,
  ) {
    const prompt = touchFirst() ? t('title.touch') : t('title.press');
    super(
      root,
      platform,
      source,
      '',
      `<p class="ew-press" aria-hidden="true">${esc(prompt)}</p>
      <p class="ew-foot" aria-hidden="true"><span>v${esc(APP_VERSION)}</span><span>${esc(t('title.unofficial'))}</span></p>`,
    );
    this.el.querySelector('.ew-press')?.classList.toggle('slow', this.still);
    this.el.setAttribute('role', 'button');
    this.el.setAttribute('tabindex', '0');
    this.el.setAttribute('aria-label', `Endless Wars. ${prompt}`);
    this.logo = new LogoView('title', 1000);
    this.el.addEventListener('click', this.go);
    addEventListener('keydown', this.onKey);
    this.el.focus({ preventScroll: true });
    this.begin();
  }

  /** A key from the shared keyboard or gamepad handlers: any key goes on. */
  key(key: string): boolean {
    if (!MODIFIERS.includes(key)) this.go();
    return true;
  }

  override destroy(): void {
    super.destroy();
    this.logo.destroy();
    removeEventListener('keydown', this.onKey);
  }

  /** The plate: prompt on its first line, then the version and the notice (two lines on a narrow screen). */
  protected arrange(fit: Fit, insets: Insets): number {
    const narrow = fit.w < NARROW;
    const plate = (narrow ? 56 : 48) + insets.bottom;
    const press = this.el.querySelector<HTMLElement>('.ew-press')!;
    const foot = this.el.querySelector<HTMLElement>('.ew-foot')!;
    press.style.bottom = `calc(var(--k) * ${plate - 20})`;
    foot.classList.toggle('narrow', narrow);
    foot.style.bottom = `calc(var(--k) * ${insets.bottom + 6})`;
    foot.style.padding = `0 calc(var(--k) * ${8 + Math.max(insets.left, insets.right)})`;
    const logoH = this.logo.canvas.height;
    // The logo a little above the middle of the picture, clear of a notch.
    this.logoY = Math.max(insets.top + 8, Math.floor(((fit.h - plate - logoH) * 2) / 5));
    return plate;
  }

  protected paint(ctx: CanvasRenderingContext2D): boolean {
    const logo = this.logo.canvas;
    ctx.drawImage(logo, Math.floor((this.view.fit.w - logo.width) / 2), this.logoY);
    return !this.logo.settled;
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
}
