import type { SceneSource } from '../../brand/title-scene.js';
import type { InProgressGame } from '../../game/in-progress.js';
import type { GameSetup } from '../../game/session.js';
import { gameSetup, type SetupDraft } from '../../game/setup-draft.js';
import { t } from '../../i18n/index.js';
import { ConsoleScreen } from '../console-screen.js';
import { esc } from '../dom.js';
import { hintsHtml, type Hint } from '../page.js';
import { ChoiceBox, type Question } from '../widgets/choice.js';
import { CursorList, markScroll, type ListRow } from '../widgets/list.js';
import { boxCss, place, tabsHtml, type Box } from '../widgets/parts.js';
import { isTall, type Fit, type Insets } from '../viewport.js';
import { pickLayout } from './layout.js';
import { replaceAsk, SetupSheet, type SheetOptions } from './sheet.js';

/** Marks the tabs' window with the sides where tabs are scrolled out of view (`more-left`, `more-right`). */
function markTabScroll(row: HTMLElement): void {
  const tabs = row.parentElement;
  tabs?.classList.toggle('more-left', row.scrollLeft > 1);
  tabs?.classList.toggle('more-right', row.scrollLeft + row.clientWidth < row.scrollWidth - 1);
}

/** What every screen of the menu needs from the app. */
export interface ScreenHooks {
  sound(use: string): void;
  back(): void;
}

/** A window opened over the list and the preview (a game's setup, a form): it takes the keys and its own clicks. */
interface ScreenWindow {
  key(key: string): boolean;
  /** The hints for the plate while it is open. */
  hints(): string;
  owns(el: HTMLElement): boolean;
  destroy(): void;
}

/**
 * A box of a screen's own above its list (`.ew-head`), which the screen's one
 * cursor can go into. Its height is in logical pixels, 0 while it is not shown.
 */
export interface HeadBox {
  height(tall: boolean): number;
  /** Draws its content; `grab`: its cursor, if it has it, takes the keyboard's focus. */
  draw(tall: boolean, grab: boolean): void;
  /** The keys it takes before the list and the screen. */
  key(key: string): boolean;
  /** The pointer is about to choose a row of the list. */
  leave(): void;
  /** The hints while it has the cursor, else null. */
  hints(): Hint[] | null;
}

/** The screens that start a game (the campaigns). */
export interface PickHooks extends ScreenHooks {
  start(setup: GameSetup): void;
  /** The game in progress a start would replace (Play asks first), or null. */
  inProgress(): InProgressGame | null;
  armyColor(army: string): number;
}

/**
 * A console screen to pick something (a mission, a map, a setting): tabs
 * along the top (← → or L / R; one tab only shows as the screen's title), a
 * list with the cursor, the preview of the chosen entry, and the windows
 * opened over them (a game's setup, a question). Subclasses say what the
 * tabs, rows and preview are; this class lays them out for any screen and
 * routes the keys and the taps. The back button at the top left is B for fingers.
 */
export abstract class PickScreen extends ConsoleScreen {
  protected readonly list: CursorList;
  protected sheet: ScreenWindow | null = null;
  protected head: HeadBox | null = null;
  private choice: ChoiceBox | null = null;
  protected previewBox: Box = { x: 0, y: 0, w: 0, h: 0 };
  /** Where the windows opened over the list go. */
  protected sheetBox: Box = { x: 0, y: 0, w: 0, h: 0 };
  /** What the open window asks to cover: the whole screen, or the list only (the preview stays in view). */
  private sheetOver: 'screen' | 'list' = 'screen';
  private listBox: Box = { x: 0, y: 0, w: 0, h: 0 };
  private tall = false;

  constructor(root: HTMLElement, platform: 'gba' | 'nds', source: SceneSource, cls: string, protected hooks: ScreenHooks) {
    super(
      root,
      platform,
      source,
      `ew-pickscreen ${cls}`,
      `<div class="ew-top"><button class="ew-back" data-cmd="back" aria-label="${esc(t('mainMenu.back'))}"><i class="ew-arr l"></i></button><div class="ew-tabs"></div></div>
      <section class="ew-box ew-head" hidden></section>
      <section class="ew-box ew-listwin"><h2 class="ew-wintitle"></h2><ul class="ew-list" role="listbox"></ul></section>
      <section class="ew-box ew-preview" aria-live="polite"></section>
      <section class="ew-box ew-setup" role="dialog" hidden></section>
      <p class="ew-band"></p>`,
    );
    const ul = this.part('.ew-list');
    this.list = new CursorList(ul, { select: (i) => this.showPreview(i), open: (i) => this.open(i), sound: hooks.sound, point: () => this.head?.leave() });
    this.el.addEventListener('click', this.onClick);
    // The preview's body is drawn again for each row: its scrolling is caught on the window; the same for the tabs.
    this.part('.ew-preview').addEventListener('scroll', (e) => markScroll(e.target as HTMLElement), { capture: true, passive: true });
    this.part('.ew-tabs').addEventListener('scroll', (e) => markTabScroll(e.target as HTMLElement), { capture: true, passive: true });
  }

  /** The tabs and the one on view (a single tab is the screen's title). */
  protected abstract tabs(): { tabs: { id: string; label: string }[]; current: string };
  protected abstract pickTab(id: string): void;
  /** The list window's title row (html, already escaped). */
  protected abstract title(): string;
  protected abstract rows(): ListRow[];
  /** The preview of row `i` for the preview window's box. */
  protected abstract preview(i: number, box: Box): string;
  protected abstract open(i: number): void;
  /** B / Escape / the back button, with no setup window open. */
  protected abstract back(): void;
  /** ← → on the list: the tabs by default. */
  protected side(dir: 1 | -1): void {
    this.stepTab(dir);
  }
  protected hints(): Hint[] {
    return ['move', 'ok', 'back', 'tabs'];
  }
  /** The part of the width the list takes when the screen is wide. */
  protected listShare = 0.54;
  /** The preview's height upright at most, in logical pixels (a map's preview by default). */
  protected previewMax = 144;

  /** Draws the tabs, the title, the rows (cursor on `index`) and the hints again. */
  protected refresh(index: number): void {
    const { tabs, current } = this.tabs();
    this.part('.ew-tabs').innerHTML = tabs.length > 1 ? tabsHtml(tabs, current) : `<h1 class="ew-toptitle">${esc(tabs[0]?.label ?? '')}</h1>`;
    this.showTab();
    this.part('.ew-wintitle').innerHTML = this.title();
    this.list.setRows(this.rows(), index);
    // A box that comes or goes with the tab moves the others.
    const headWanted = !!this.head?.height(this.tall);
    if (headWanted === this.part('.ew-head').hidden) this.arrange(this.view.fit, this.view.insets);
    this.head?.draw(this.tall, true);
    this.showHints();
  }

  /** The cursor moved within the head box: the preview and the hints follow. */
  protected headMoved(): void {
    this.showPreview(this.list.index);
    this.showHints();
  }

  /**
   * Opens the setup window on a draft; Play starts the game with a new seed (`board`: its
   * Leaderboard entry). A mission's short window covers the list only: its preview stays.
   */
  protected openSetup(draft: SetupDraft, opts: SheetOptions, game: PickHooks, board?: (d: SetupDraft) => void): void {
    const { hooks } = this;
    this.openWindow((el) => new SetupSheet(el, draft, opts, {
      play: (d) => game.start(gameSetup(d, (Math.random() * 2 ** 31) | 0)),
      inProgress: game.inProgress,
      ...(board ? { board } : {}),
      close: () => {
        hooks.sound('ui:close');
        this.closeSheet();
      },
      sound: hooks.sound,
      armyColor: game.armyColor,
      changed: () => this.showHints(),
    }), opts.mission ? 'list' : 'screen');
  }

  /** Opens a window over the list and the preview, or the list only (`make` fills the window's element). */
  protected openWindow(make: (el: HTMLElement) => ScreenWindow, over: 'screen' | 'list' = 'screen'): void {
    this.sheet?.destroy();
    const el = this.part('.ew-setup');
    this.sheetOver = over;
    this.placeSheet();
    el.hidden = false;
    this.sheet = make(el);
    this.showHints();
  }

  protected closeSheet(): void {
    this.sheet?.destroy();
    this.sheet = null;
    this.part('.ew-setup').hidden = true;
    this.showHints();
    this.list.select(this.list.index, false);
  }

  /**
   * Places the open window: over the list only when it asks so and the screen is upright (the
   * preview above stays in view); side by side, the list is too narrow for it: the whole screen.
   */
  private placeSheet(): void {
    const el = this.part('.ew-setup');
    const overList = this.sheetOver === 'list' && this.tall;
    el.classList.toggle('over-list', overList);
    place(el, boxCss(overList ? this.listBox : this.sheetBox));
  }

  /** Asks a question in a small window over the screen; `answer` gets the choice (null: cancelled). */
  protected ask(q: Question, answer: (id: string | null) => void): void {
    this.choice?.destroy();
    this.choice = new ChoiceBox(this.screen, q, {
      pick: (id) => {
        this.closeChoice();
        answer(id);
      },
      sound: this.hooks.sound,
    });
    this.choice.layout(this.view.fit);
    this.showHints();
  }

  /** Starts a game, asked first (under `title`) when `replaced`, a game in progress, would be lost. */
  protected startOver(replaced: InProgressGame | null, title: string, start: () => void): void {
    if (!replaced) return start();
    this.ask(replaceAsk(title, replaced), (answer) => {
      if (answer === 'yes') start();
    });
  }

  private closeChoice(): void {
    this.choice?.destroy();
    this.choice = null;
    this.showHints();
    if (!this.sheet) this.list.select(this.list.index, false);
  }

  /** True while a question is over the screen. */
  protected get asking(): boolean {
    return !!this.choice;
  }

  /** True when the list itself is a level below another (a series' missions): Back returns to it first. */
  protected deeper(): boolean {
    return false;
  }

  /** The browser's Back: one level up as Escape goes (a question, a window, a deeper list); false at the first level. */
  stepBack(): boolean {
    if (this.gone || !(this.choice || this.sheet || this.deeper())) return false;
    this.key('Escape');
    return true;
  }

  key(key: string): boolean {
    if (this.gone) return true;
    if (this.choice) return this.choice.key(key);
    if (this.sheet) return this.sheet.key(key);
    if (this.head?.key(key)) return true;
    if (key === 'PageUp' || key === 'PageDown') this.page(key === 'PageDown' ? 1 : -1);
    else if (key === 'ArrowLeft' || key === 'ArrowRight') this.side(key === 'ArrowRight' ? 1 : -1);
    else if (key === 'Escape' || key === 'Backspace') {
      this.hooks.sound('ui:close');
      this.back();
    } else this.list.key(key);
    return true;
  }

  override destroy(): void {
    this.choice?.destroy();
    this.sheet?.destroy();
    super.destroy();
  }

  protected part(sel: string): HTMLElement {
    const el = this.el.querySelector<HTMLElement>(sel);
    if (!el) throw new Error(`missing ${sel}`);
    return el;
  }

  /** Tabs wider than a phone held upright scroll sideways: the chosen one is kept in view, an arrow shows the hidden ones. */
  private showTab(): void {
    const row = this.el.querySelector<HTMLElement>('.ew-tabrow');
    const on = row?.querySelector<HTMLElement>('.ew-tab.on');
    if (!row || !on) return;
    const left = on.offsetLeft - row.offsetLeft;
    // The width an arrow covers at each end (menus.css).
    const clear = parseFloat(getComputedStyle(row).scrollPaddingLeft) || 0;
    if (left - clear < row.scrollLeft) row.scrollLeft = left - clear;
    else if (left + on.offsetWidth + clear > row.scrollLeft + row.clientWidth) row.scrollLeft = left + on.offsetWidth + clear - row.clientWidth;
    markTabScroll(row);
  }

  /** L / R: the tabs by default. */
  protected page(dir: 1 | -1): void {
    this.stepTab(dir);
  }

  protected scrollPreview(dir: 1 | -1): void {
    const body = this.part('.ew-pbody');
    body.scrollTop += dir * Math.max(8, body.clientHeight - 16);
  }

  private stepTab(dir: 1 | -1): void {
    const { tabs, current } = this.tabs();
    // No tabs: L / R scroll a long preview.
    if (tabs.length < 2) return this.scrollPreview(dir);
    const i = tabs.findIndex((tab) => tab.id === current);
    const next = tabs[(i + dir + tabs.length) % tabs.length];
    if (!next) return;
    this.hooks.sound('ui:menuCursor');
    this.pickTab(next.id);
  }

  private showPreview(i: number): void {
    this.part('.ew-preview').innerHTML = `<div class="ew-pbody">${this.preview(i, this.previewBox)}</div>`;
    markScroll(this.part('.ew-pbody'));
  }

  /** Draws the preview of the row under the cursor again (an answer came), where it was scrolled; the focus stays. */
  protected redrawPreview(): void {
    const top = this.part('.ew-pbody').scrollTop;
    this.showPreview(this.list.index);
    this.part('.ew-pbody').scrollTop = top;
    markScroll(this.part('.ew-pbody'));
  }

  protected showHints(): void {
    this.part('.ew-band').innerHTML = (this.choice ?? this.sheet)?.hints() ?? hintsHtml(this.head?.hints() ?? this.hints());
  }

  private onClick = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]');
    if (this.choice || !el || this.sheet?.owns(el)) return;
    const cmd = el.dataset.cmd;
    if (cmd === 'back') this.key('Escape');
    else if (cmd === 'tab' && el.dataset.id) {
      this.hooks.sound('ui:menuCursor');
      this.pickTab(el.dataset.id);
    } else this.command(cmd ?? '', el);
  };

  /** Other buttons of the screen (`data-cmd`). */
  protected command(_cmd: string, _el: HTMLElement): void {}

  protected arrange(fit: Fit, insets: Insets): number {
    const l = pickLayout(fit, insets, this.listShare, this.previewMax, this.head?.height(isTall(fit)));
    const head = this.part('.ew-head');
    head.hidden = !l.head;
    if (l.head) place(head, boxCss(l.head));
    place(this.part('.ew-top'), boxCss(l.top));
    place(this.part('.ew-listwin'), boxCss(l.list));
    place(this.part('.ew-preview'), boxCss(l.preview));
    place(this.part('.ew-band'), { bottom: insets.bottom, 'padding-left': 6 + insets.left });
    this.el.classList.toggle('tall', l.tall);
    this.previewBox = l.preview;
    this.sheetBox = l.sheet;
    this.listBox = l.list;
    this.tall = l.tall;
    this.head?.draw(l.tall, false);
    this.placeSheet();
    this.showPreview(this.list.index);
    this.list.scrollTo();
    this.showTab();
    this.choice?.layout(fit);
    return l.plate;
  }

  protected paint(): boolean {
    return false;
  }
}
