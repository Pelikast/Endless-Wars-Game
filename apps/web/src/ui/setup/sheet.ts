/**
 * The setup window opened on a mission or a map: what to know before
 * playing, who plays each army and with which CO (value pickers), then the
 * buttons (rules, editor, play). The rules of the map show in the same window.
 */
import { t } from '../../i18n/index.js';
import { armyName, coLabel } from '../../names.js';
import { rulesFor } from '../../game/session.js';
import { rowValue, setupRows, stepRow, type SetupDraft, type SetupRow } from '../../game/setup-draft.js';
import { esc, hex } from '../dom.js';
import { rulesBodyHtml } from '../game-ui.js';
import { hintsHtml } from '../page.js';
import { markScroll } from '../widgets/list.js';
import { pickerHtml } from '../widgets/parts.js';

type SheetAction = 'rules' | 'editMap' | 'play';

export interface SheetOptions {
  title: string;
  /** Html shown above the armies (objectives, warnings), already escaped. */
  notes: string;
  /** Free battle: the base game is a row too. */
  withBase: boolean;
  actions: SheetAction[];
  playable: boolean;
}

interface SheetHooks {
  play(d: SetupDraft): void;
  editMap?(d: SetupDraft): void;
  close(): void;
  sound(use: string): void;
  armyColor(army: string): number;
  /** Drawn again: the hints may have changed. */
  changed(): void;
}

type Item = { row: SetupRow } | { action: SheetAction | 'closeRules' };

/** The army's name labels its first line (who plays it). */
function rowLabel(d: SetupDraft, row: SetupRow): string {
  if (row.kind === 'who') return armyName(d.map.players[row.player]?.army ?? '');
  return t({ base: 'home.baseGame', level: 'home.level', co: 'setup.co', tag: 'home.tagCo' }[row.kind]);
}

/** Html of the armies: one block of lines per army, in its colour. */
function armiesHtml(draft: SetupDraft, rows: SetupRow[], picker: (row: SetupRow) => string, color: (army: string) => number): string {
  return draft.map.players
    .map((p, i) => {
      const own = rows.filter((r) => r.kind !== 'base' && r.player === i);
      return `<div class="ew-player" style="--army:${hex(color(p.army))}">${own.map(picker).join('')}</div>`;
    })
    .join('');
}

function valueLabel(row: SetupRow, v: string): string {
  switch (row.kind) {
    case 'base':
      return t(`games.${v}`);
    case 'who':
      return t(`home.${v}`);
    case 'level':
      return t(`aiLevels.${v}`);
    case 'co':
      return v ? coLabel(v) : t('home.noCo');
    case 'tag':
      return v ? coLabel(v) : t('home.noTag');
  }
}

/** Scrolls `box` (never its ancestors) so that `el` shows. */
function keepInView(box: HTMLElement, el: HTMLElement): void {
  const top = el.offsetTop - box.offsetTop;
  if (top < box.scrollTop) box.scrollTop = top;
  else if (top + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top + el.offsetHeight - box.clientHeight;
}

/** Keys: ↑ ↓ choose a line, ← → change its value, A presses a button, B closes (the rules first). */
export class SetupSheet {
  private items: Item[] = [];
  private focus = 0;
  private rules = false;

  constructor(
    private el: HTMLElement,
    private draft: SetupDraft,
    private opts: SheetOptions,
    private hooks: SheetHooks,
  ) {
    el.addEventListener('click', this.onClick);
    this.render();
    this.moveTo(this.firstAction(), false);
  }

  /** The hints for the plate while the window is open. */
  hints(): string {
    return hintsHtml(this.rules ? ['move', 'back'] : ['move', 'change', 'ok', 'back']);
  }

  key(key: string): boolean {
    const n = this.items.length;
    const item = this.items[this.focus];
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      this.moveTo((this.focus + (key === 'ArrowDown' ? 1 : n - 1)) % n);
      // The rules are a page to read: the arrows scroll it.
      if (this.rules) this.body().scrollTop += (key === 'ArrowDown' ? 1 : -1) * 32;
    } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const dir = key === 'ArrowRight' ? 1 : -1;
      if (item && 'row' in item) this.step(item.row, dir);
      else if (item) this.moveAction(dir);
    } else if (key === 'Enter' || key === ' ') {
      if (item && 'row' in item) this.step(item.row, 1);
      else if (item) this.press(item.action);
    } else if (key === 'Escape' || key === 'Backspace') {
      if (this.rules) this.press('closeRules');
      else this.hooks.close();
    }
    return true;
  }

  /** True for the window's own buttons (it handles their clicks). */
  owns(el: HTMLElement): boolean {
    return this.el.contains(el);
  }

  destroy(): void {
    this.el.removeEventListener('click', this.onClick);
    this.el.innerHTML = '';
  }

  private body(): HTMLElement {
    return this.el.querySelector<HTMLElement>('.ew-sheetbody') ?? this.el;
  }

  private firstAction(): number {
    const i = this.items.findIndex((it) => 'action' in it && it.action === 'play');
    return i >= 0 ? i : 0;
  }

  private render(): void {
    const { draft, opts } = this;
    const actions = opts.actions.filter((a) => a !== 'play' || opts.playable);
    let body: string;
    let bar: string;
    if (this.rules) {
      const { rules, exact } = rulesFor(draft.map, draft.base);
      body = rulesBodyHtml(rules, exact);
      bar = `<button class="ew-cmd" data-cmd="closeRules" data-item="0">${esc(t('rules.close'))}</button>`;
      this.items = [{ action: 'closeRules' }];
    } else {
      const rows = setupRows(draft, opts.withBase);
      this.items = [...rows.map((row) => ({ row })), ...actions.map((action) => ({ action }))];
      const picker = (row: SetupRow) => {
        const k = rows.indexOf(row);
        return pickerHtml(String(k), rowLabel(draft, row), valueLabel(row, rowValue(draft, row)), k === this.focus, row.kind === 'who' ? 'ew-armyline' : '');
      };
      const base = opts.withBase && rows[0] ? picker(rows[0]) : '';
      const armies = armiesHtml(draft, rows, picker, this.hooks.armyColor);
      body = `${opts.notes}${base}${armies}${opts.playable ? '' : `<p class="ew-warn">${esc(t('rom.notPlayable'))}</p>`}`;
      bar = actions
        .map((a) => {
          const k = rows.length + actions.indexOf(a);
          const label = { rules: 'home.viewRules', editMap: 'home.editMap', play: 'home.play' }[a];
          return `<button class="ew-cmd${a === 'play' ? ' primary' : ''}${k === this.focus ? ' on' : ''}" data-cmd="${a}" data-item="${k}">${esc(t(label))}</button>`;
        })
        .join('');
    }
    this.focus = Math.min(this.focus, this.items.length - 1);
    const scroll = this.el.querySelector<HTMLElement>('.ew-sheetbody')?.scrollTop ?? 0;
    this.el.innerHTML = `<h2 class="ew-wintitle">${esc(opts.title)}</h2><div class="ew-sheetbody${this.rules ? ' ew-rules' : ''}">${body}</div><div class="ew-sheetbar">${bar}</div>`;
    const box = this.body();
    box.scrollTop = scroll;
    box.addEventListener('scroll', () => markScroll(box), { passive: true });
    this.moveTo(this.focus, false);
    markScroll(box);
    this.hooks.changed();
  }

  private moveTo(i: number, sound = true): void {
    if (sound && i !== this.focus) this.hooks.sound('ui:menuCursor');
    this.focus = i;
    this.el.querySelectorAll<HTMLElement>('.ew-pick, .ew-cmd').forEach((e) => e.classList.remove('on'));
    const item = this.items[i];
    const el =
      item && 'row' in item
        ? this.el.querySelector<HTMLElement>(`.ew-pick[data-row="${i}"]`)
        : this.el.querySelector<HTMLElement>(`[data-item="${i}"]`);
    if (!el) return;
    el.classList.add('on');
    if (el.classList.contains('ew-pick')) {
      el.tabIndex = -1;
      keepInView(this.body(), el);
    }
    el.focus({ preventScroll: true });
  }

  private moveAction(dir: number): void {
    const firstAction = this.items.findIndex((it) => 'action' in it);
    const n = this.items.length - firstAction;
    this.moveTo(firstAction + ((this.focus - firstAction + dir + n) % n));
  }

  private step(row: SetupRow, dir: 1 | -1): void {
    this.hooks.sound('ui:menuCursor');
    const rows = setupRows(this.draft, this.opts.withBase);
    const at = rows.findIndex((r) => r.kind === row.kind && (r.kind === 'base' || (row.kind !== 'base' && r.player === row.player)));
    this.draft = stepRow(this.draft, row, dir);
    // A computer player gains a difficulty line: the focus stays on the same line.
    this.focus = at;
    this.render();
  }

  private press(action: SheetAction | 'closeRules'): void {
    this.hooks.sound(action === 'closeRules' ? 'ui:close' : 'ui:confirm');
    if (action === 'play') this.hooks.play(this.draft);
    else if (action === 'editMap') this.hooks.editMap?.(this.draft);
    else {
      this.rules = action === 'rules';
      this.render();
      this.moveTo(this.rules ? 0 : this.firstAction(), false);
    }
  }

  private onClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement;
    const el = target.closest<HTMLElement>('[data-cmd]');
    if (el?.dataset.cmd === 'step') {
      const item = this.items[Number(el.dataset.id)];
      if (item && 'row' in item) {
        this.focus = Number(el.dataset.id);
        this.step(item.row, Number(el.dataset.step) < 0 ? -1 : 1);
      }
      return;
    }
    if (el && el.dataset.item !== undefined) {
      this.focus = Number(el.dataset.item);
      this.press(el.dataset.cmd as SheetAction | 'closeRules');
      return;
    }
    // A tap on a line chooses it.
    const pick = target.closest<HTMLElement>('.ew-pick');
    if (pick) this.moveTo(Number(pick.dataset.row));
  };
}
