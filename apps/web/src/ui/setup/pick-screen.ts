import type { SceneSource } from '../../brand/title-scene.js';
import type { GameSetup } from '../../game/session.js';
import { gameSetup, type SetupDraft } from '../../game/setup-draft.js';
import { t } from '../../i18n/index.js';
import { ConsoleScreen } from '../console-screen.js';
import { esc } from '../dom.js';
import { hintsHtml, type Hint } from '../page.js';
import { CursorList, type ListRow } from '../widgets/list.js';
import { boxCss, place, tabsHtml, type Box } from '../widgets/parts.js';
import type { Fit, Insets } from '../viewport.js';
import { pickLayout } from './layout.js';
import { SetupSheet, type SheetOptions } from './sheet.js';

export interface PickHooks {
  sound(use: string): void;
  start(setup: GameSetup): void;
  back(): void;
  armyColor(army: string): number;
}

/**
 * A console screen to pick something to play: tabs along the top (← → or
 * L / R), a list with the cursor, the preview of the chosen entry, and a
 * setup window opened over them. Subclasses say what the tabs, rows and
 * preview are; this class lays them out for any screen and routes the keys
 * and the taps. The back button at the top left is B for fingers.
 */
export abstract class PickScreen extends ConsoleScreen {
  protected readonly list: CursorList;
  protected sheet: SetupSheet | null = null;
  protected previewBox: Box = { x: 0, y: 0, w: 0, h: 0 };

  constructor(root: HTMLElement, platform: 'gba' | 'nds', source: SceneSource, cls: string, protected hooks: PickHooks) {
    super(
      root,
      platform,
      source,
      `ew-pickscreen ${cls}`,
      `<div class="ew-top"><button class="ew-back" data-cmd="back" aria-label="${esc(t('mainMenu.back'))}"><i class="ew-arr l"></i></button><div class="ew-tabs"></div></div>
      <section class="ew-box ew-listwin"><h2 class="ew-wintitle"></h2><ul class="ew-list" role="listbox"></ul></section>
      <section class="ew-box ew-preview" aria-live="polite"></section>
      <section class="ew-box ew-setup" role="dialog" hidden></section>
      <p class="ew-band"></p>`,
    );
    const ul = this.part('.ew-list');
    this.list = new CursorList(ul, { select: (i) => this.showPreview(i), open: (i) => this.open(i), sound: hooks.sound });
    this.el.addEventListener('click', this.onClick);
  }

  /** The tabs and the one on view. */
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

  /** Draws the tabs, the title, the rows (cursor on `index`) and the hints again. */
  protected refresh(index: number): void {
    const { tabs, current } = this.tabs();
    this.part('.ew-tabs').innerHTML = tabs.length > 1 ? tabsHtml(tabs, current) : '';
    this.part('.ew-wintitle').innerHTML = this.title();
    this.list.setRows(this.rows(), index);
    this.showHints();
  }

  /** Opens the setup window on a draft; Play starts the game with a new seed. */
  protected openSetup(draft: SetupDraft, opts: SheetOptions, editMap?: (d: SetupDraft) => void): void {
    const el = this.part('.ew-setup');
    el.hidden = false;
    const { hooks } = this;
    this.sheet = new SetupSheet(el, draft, opts, {
      play: (d) => hooks.start(gameSetup(d, (Math.random() * 2 ** 31) | 0)),
      editMap,
      close: () => {
        hooks.sound('ui:close');
        this.closeSheet();
      },
      sound: hooks.sound,
      armyColor: hooks.armyColor,
      changed: () => this.showHints(),
    });
    this.showHints();
  }

  protected closeSheet(): void {
    this.sheet?.destroy();
    this.sheet = null;
    this.part('.ew-setup').hidden = true;
    this.showHints();
    this.list.select(this.list.index, false);
  }

  key(key: string): boolean {
    if (this.gone) return true;
    if (this.sheet) return this.sheet.key(key);
    if (key === 'PageUp' || key === 'PageDown') this.stepTab(key === 'PageDown' ? 1 : -1);
    else if (key === 'ArrowLeft' || key === 'ArrowRight') this.side(key === 'ArrowRight' ? 1 : -1);
    else if (key === 'Escape' || key === 'Backspace') {
      this.hooks.sound('ui:close');
      this.back();
    } else this.list.key(key);
    return true;
  }

  override destroy(): void {
    this.sheet?.destroy();
    super.destroy();
  }

  protected part(sel: string): HTMLElement {
    const el = this.el.querySelector<HTMLElement>(sel);
    if (!el) throw new Error(`missing ${sel}`);
    return el;
  }

  private stepTab(dir: 1 | -1): void {
    const { tabs, current } = this.tabs();
    if (tabs.length < 2) return;
    const i = tabs.findIndex((tab) => tab.id === current);
    const next = tabs[(i + dir + tabs.length) % tabs.length];
    if (!next) return;
    this.hooks.sound('ui:menuCursor');
    this.pickTab(next.id);
  }

  private showPreview(i: number): void {
    this.part('.ew-preview').innerHTML = this.preview(i, this.previewBox);
  }

  private showHints(): void {
    this.part('.ew-band').innerHTML = this.sheet ? this.sheet.hints() : hintsHtml(this.hints());
  }

  private onClick = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]');
    if (!el || this.sheet?.owns(el)) return;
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
    const l = pickLayout(fit, insets);
    place(this.part('.ew-top'), boxCss(l.top));
    place(this.part('.ew-listwin'), boxCss(l.list));
    place(this.part('.ew-preview'), boxCss(l.preview));
    place(this.part('.ew-setup'), boxCss(l.sheet));
    place(this.part('.ew-band'), { bottom: insets.bottom, 'padding-left': 6 + insets.left });
    this.el.classList.toggle('tall', l.tall);
    this.previewBox = l.preview;
    this.showPreview(this.list.index);
    this.list.scrollTo();
    return l.plate;
  }

  protected paint(): boolean {
    return false;
  }
}
