import { t } from '../i18n/index.js';
import { LogoView } from '../brand/logo-view.js';
import type { SceneSource } from '../brand/title-scene.js';
import type { MenuEntry } from './boot.js';
import { esc } from './dom.js';
import { ConsoleScreen } from './console-screen.js';
import { hintsHtml } from './page.js';
import { APP_VERSION } from './title-screen.js';
import { isTall, type Fit, type Insets } from './viewport.js';
import { ChoiceBox, type Question } from './widgets/choice.js';
import { boxCss, place, type Box } from './widgets/parts.js';

/** One entry of the menu window, in logical pixels (a 16-pixel touch row is 32 CSS pixels or more on phones). */
const ROW = 16;
/** The row on a screen too low for all the entries at `ROW` (a GBA-shaped screen with Continue and the challenge). */
const SHORT_ROW = 14;

/** Where the main menu's parts go on a `fit.w` x `fit.h` screen (logical pixels). */
export type MenuLayout = {
  win: Box;
  /** Height of one entry's row. */
  row: number;
  logo: { x: number; y: number };
  /** Height of the plate at the bottom, safe area included. */
  plate: number;
  /** Top of the phrase about the chosen entry, on the plate (null: no room, the plate only has the hints). */
  about: number | null;
  /** Upright: the plate shows the version and the notice rather than the key hints. */
  tall: boolean;
};

/**
 * The main menu's layout. Upright (a phone held in portrait): our logo at the
 * top, the window of entries centred below it, the plate at the bottom with
 * the phrase about the chosen entry, the version and the notice. Wide: the
 * window on the left, the logo at the top right, the plate with the phrase
 * when there is room, else only the hints line. Everything stays clear of
 * the notch and the home bar (`insets`).
 */
export function menuLayout(fit: { w: number; h: number }, insets: Insets, entries: number, logo: { w: number; h: number }): MenuLayout {
  if (isTall(fit)) {
    const winH = entries * ROW + 16;
    const plate = 58 + insets.bottom;
    const w = Math.min(fit.w - 32, 176);
    const top = insets.top + 12 + logo.h + 8;
    const y = Math.max(top, Math.floor((top + fit.h - plate - 8 - winH) / 2));
    return { win: { x: Math.floor((fit.w - w) / 2), y, w, h: winH }, row: ROW, logo: { x: Math.floor((fit.w - logo.w) / 2), y: insets.top + 12 }, plate, about: fit.h - plate + 8, tall: true };
  }
  const free = fit.h - insets.top - insets.bottom - 16;
  const row = entries * ROW + 16 + 8 <= free ? ROW : SHORT_ROW;
  const winH = entries * row + 16;
  const roomy = free - winH >= 48;
  const plate = (roomy ? 44 : 16) + insets.bottom;
  const x = insets.left + 8;
  let w = fit.w >= 256 ? 136 : 128;
  const logoPos = { x: fit.w - logo.w - 8 - insets.right, y: insets.top + 8 };
  // Under the logo when they would meet; beside it, a little narrower, when there is no room under it.
  let top = insets.top + 8;
  if (logoPos.x < x + w) {
    if (logoPos.y + logo.h + 4 + winH <= fit.h - plate) top = logoPos.y + logo.h + 4;
    else w = logoPos.x - 4 - x;
  }
  const y = Math.max(top, Math.floor((fit.h - plate - winH) / 2));
  return { win: { x, y, w, h: winH }, row, logo: logoPos, plate, about: roomy ? fit.h - plate + 6 : null, tall: false };
}

/**
 * The main menu: the title's console screen goes on (the main ROM's world
 * still moving behind, the whole window covered), with our small logo, a
 * window of entries and the plate at the bottom. Up / down move the brass
 * cursor (wrapping), A / Enter opens, B / Escape goes back to the title;
 * mouse and touch pick an entry directly. Turning the phone lays it out again.
 */
export class MainMenu extends ConsoleScreen {
  private logo: LogoView;
  private index = 0;
  private row = ROW;
  private logoAt = { x: 0, y: 0 };
  /** A window open over the menu: it takes the keys and its own clicks. */
  private window: ChoiceBox | null = null;

  constructor(
    root: HTMLElement,
    platform: 'gba' | 'nds',
    source: SceneSource,
    private entries: MenuEntry[],
    private hooks: { pick(e: MenuEntry): void; back(): void; sound(use: string): void },
    focus: MenuEntry | null = null,
    /** After the first import: the phrase under the menu says where to begin while the cursor is on the campaigns. */
    private welcome = false,
    /** The challenge of the day in progress, by its name: the phrase under Continue. */
    private resumed: string | null = null,
  ) {
    const items = entries
      .map((e, i) => `<li><button class="ew-item" data-entry="${e}" data-i="${i}">${esc(t(`mainMenu.entries.${e}`))}</button></li>`)
      .join('');
    super(
      root,
      platform,
      source,
      'ew-menu',
      `<nav class="ew-menuwin" aria-label="${esc(t('mainMenu.title'))}"><ul>${items}</ul><i class="ew-cursor" aria-hidden="true"></i></nav>
      <p class="ew-about" aria-live="polite"></p>
      <p class="ew-foot ew-menufoot" aria-hidden="true"><span>v${esc(APP_VERSION)}</span><span>${esc(t('title.unofficial'))}</span></p>
      <p class="ew-band">${hintsHtml(['move', 'ok', 'back'])}</p>`,
    );
    this.index = Math.max(0, focus ? entries.indexOf(focus) : 0);
    this.logo = new LogoView('compact', 1000, false);
    this.el.addEventListener('click', this.onClick);
    this.el.addEventListener('pointermove', this.onHover);
    this.select(this.index, false);
    this.begin();
  }

  /** A number beside an entry (the online battles waiting for the player's turn); 0 removes it. */
  setBadge(entry: MenuEntry, n: number): void {
    const item = this.el.querySelector<HTMLElement>(`[data-entry="${entry}"]`);
    if (!item || this.gone) return;
    item.querySelector('.ew-badge')?.remove();
    if (n > 0) item.insertAdjacentHTML('beforeend', ` <b class="ew-badge" aria-label="${esc(t('match.badge', { n }))}">${n}</b>`);
  }

  /** Opens a window over the menu; `answer` gets the choice (null: closed). */
  ask(q: Question, answer: (id: string | null) => void): void {
    this.window?.destroy();
    this.window = new ChoiceBox(this.screen, q, {
      pick: (id) => {
        this.closeWindow();
        answer(id);
      },
      sound: this.hooks.sound,
    });
    this.window.layout(this.view.fit);
    this.showHints();
  }

  /** The browser's Back closes a window first, as Escape does; false without one. */
  stepBack(): boolean {
    if (this.gone || !this.window) return false;
    this.key('Escape');
    return true;
  }

  /** Keyboard and gamepad (shared handlers). */
  key(key: string): boolean {
    if (this.window) return this.window.key(key);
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

  override destroy(): void {
    this.window?.destroy();
    super.destroy();
    this.logo.destroy();
  }

  private closeWindow(): void {
    this.window?.destroy();
    this.window = null;
    this.showHints();
    this.select(this.index, false);
  }

  private showHints(): void {
    const band = this.el.querySelector<HTMLElement>('.ew-band');
    if (band) band.innerHTML = this.window?.hints() ?? hintsHtml(['move', 'ok', 'back']);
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
    cursor.style.top = `calc(var(--k) * ${i * this.row + (this.row - 8) / 2})`;
    buttons[i]?.focus({ preventScroll: true });
    const about = this.el.querySelector<HTMLElement>('.ew-about');
    const entry = this.entries[i];
    if (about) about.textContent = this.aboutText(entry);
  }

  private aboutText(entry: MenuEntry | undefined): string {
    if (entry === 'continue' && this.resumed) return t('daily.resume', { name: this.resumed });
    return this.welcome && entry === 'campaign' ? t('welcome.line') : t(`mainMenu.about.${entry}`);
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

  protected arrange(fit: Fit, insets: Insets): number {
    const logo = this.logo.canvas;
    const l = menuLayout(fit, insets, this.entries.length, { w: logo.width, h: logo.height });
    this.logoAt = l.logo;
    place(this.el.querySelector('.ew-menuwin'), boxCss(l.win));
    this.placeRows(l.row);
    const about = this.el.querySelector<HTMLElement>('.ew-about');
    about?.toggleAttribute('hidden', l.about === null);
    place(about, { top: l.about, left: 16 + insets.left, right: 16 + insets.right });
    const side = 16 + Math.max(insets.left, insets.right);
    const foot = this.el.querySelector<HTMLElement>('.ew-menufoot');
    // Wide: the version line only replaces the hints on touch screens (CSS), on the hints' line.
    foot?.classList.toggle('low', !l.tall);
    place(foot, { bottom: insets.bottom + (l.tall ? 6 : 2), left: side, right: side });
    const band = this.el.querySelector<HTMLElement>('.ew-band');
    band?.toggleAttribute('hidden', l.tall);
    place(band, { bottom: insets.bottom, 'padding-left': 6 + insets.left });
    this.window?.layout(fit);
    return l.plate;
  }

  private placeRows(row: number): void {
    this.row = row;
    this.el.querySelectorAll<HTMLElement>('.ew-item').forEach((b, i) => place(b, { top: i * row, height: row, 'line-height': row }));
    place(this.el.querySelector('.ew-cursor'), { top: this.index * row + (row - 8) / 2 });
  }

  protected paint(ctx: CanvasRenderingContext2D): boolean {
    ctx.drawImage(this.logo.canvas, this.logoAt.x, this.logoAt.y);
    return false;
  }
}
