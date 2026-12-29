/**
 * The setup window opened on a mission or a map: what to know before
 * playing, the settings (value pickers), entries to the other pages
 * (advanced options, leaderboard, rules) and Play. A mission of a ROM shows
 * only its difficulty: who plays each army and the COs wait behind
 * "Advanced options", as the original games choose them for the player. The
 * match rules of a free map and the original's bugs have pages of their own, a level below the line that
 * leads to each.
 * When a game is in progress, Play first asks whether to replace it (the
 * device keeps one game: Continue's).
 */
import { bugFixGroupState } from '@awm/engine';
import type { InProgressGame } from '../../game/in-progress.js';
import { matchRulesOf } from '../../game/match-rules.js';
import { challengeName } from '../daily/label.js';
import { t } from '../../i18n/index.js';
import { armyName, coLabel } from '../../names.js';
import { rulesFor } from '../../game/session.js';
import { bugFixRows, matchRuleRows, missionRows, rowValue, setupRows, stepRow, type SetupDraft, type SetupRow } from '../../game/setup-draft.js';
import { esc, hex } from '../dom.js';
import { rulesBodyHtml } from '../game/rules-sheet.js';
import { hintsHtml } from '../page.js';
import type { Question } from '../widgets/choice.js';
import { keepInView, markScroll } from '../widgets/list.js';
import { notedHtml, pickerHtml } from '../widgets/parts.js';
import { bugFixesValue, bugHelp, bugName, bugSwitchValue } from './bug-fixes.js';
import { matchRuleLabel, matchRulesValue, matchRuleValue } from './match-rules.js';

/**
 * Entries to the window's other pages, the leaderboard, Play (and its question's answers), the match rules'
 * return to the map's own, and the button that comes back.
 */
type SheetAction = 'advanced' | 'board' | 'rules' | 'play' | 'replace' | 'keep' | 'reset' | 'done';
type Page = 'main' | 'advanced' | 'rules' | 'match' | 'bugs';

/** The line that leads to each page reached by a line of the settings. */
const PAGE_ROW: Partial<Record<Page, SetupRow['kind']>> = { match: 'matchRules', bugs: 'fixBugs' };

export interface SheetOptions {
  title: string;
  /** Html shown above the settings (objectives, warnings), already escaped. */
  notes: string;
  playable: boolean;
  /** A line under the settings about the game as set up (whether it counts for the mission's leaderboard). */
  note?: (d: SetupDraft) => string;
  /** A mission of a ROM: the short page (difficulty, Play), the armies behind Advanced options. */
  mission?: boolean;
}

interface SheetHooks {
  play(d: SetupDraft): void;
  /** The game in progress that Play would replace, asked about first; absent or null: none. */
  inProgress?(): InProgressGame | null;
  /** The mission's leaderboard, over the window (absent: no Leaderboard entry); it comes back with this draft. */
  board?(d: SetupDraft): void;
  close(): void;
  sound(use: string): void;
  armyColor(army: string): number;
  /** Drawn again: the hints may have changed. */
  changed(): void;
}

type Item = { row: SetupRow } | { action: SheetAction };

const ACTION_LABELS: Record<SheetAction, string> = {
  advanced: 'setup.advanced',
  board: 'missionBoard.open',
  rules: 'home.viewRules',
  play: 'home.play',
  replace: 'replaceGame.yes',
  keep: 'replaceGame.no',
  reset: 'matchRules.reset',
  done: 'mainMenu.back',
};

/** The settings of the whole game rather than of an army: they follow the armies, with their line of help if any. */
const GAME_ROW_HELP: Partial<Record<SetupRow['kind'], string | null>> = { matchRules: null, luckLock: 'setup.luckLockHelp', fixBugs: null };

/** The question Play asks while a game is in progress: what it would replace, and a ranked attempt lost with it. */
export function replaceQuestion(g: InProgressGame): string {
  const name = g.dailyOn ? challengeName(g.dailyOn) : g.name || t('editor.untitled');
  const question = t('replaceGame.question', { name, day: g.day });
  return g.ranked ? `${question} ${t('replaceGame.ranked')}` : question;
}

/** The same question in a window of its own, for a page whose Play has no bar to ask in: the cursor on No. */
export function replaceAsk(title: string, g: InProgressGame): Question {
  const choices = [{ id: 'no', label: t('replaceGame.no') }, { id: 'yes', label: t('replaceGame.yes'), primary: true }];
  return { title, text: replaceQuestion(g), choices };
}

/** The bar at the bottom of the window: its buttons (`item`: their place in the cursor's order), after the question they answer. */
export function sheetBarHtml(buttons: { action: SheetAction; item: number }[], question: string | null): string {
  const ask = question === null ? '' : `<p class="ew-ask" role="alert">${esc(question)}</p>`;
  const html = buttons.map(
    ({ action, item }) =>
      `<button class="ew-cmd${action === 'play' || action === 'replace' ? ' primary' : ''}" data-cmd="${action}" data-item="${item}">${esc(t(ACTION_LABELS[action]))}</button>`,
  );
  return ask + html.join('');
}

/** The army's name labels its first line (who plays it). */
function rowLabel(d: SetupDraft, row: SetupRow): string {
  if (row.kind === 'who') return armyName(d.map.players[row.player]?.army ?? '');
  if (row.kind === 'bugFix') return bugName(row.group, d.base);
  if (row.kind === 'rule') return matchRuleLabel(row.rule);
  return t({ level: 'home.level', difficulty: 'setup.difficulty', co: 'setup.co', tag: 'home.tagCo', matchRules: 'matchRules.title', fixBugs: 'setup.fixBugs', luckLock: 'setup.luckLock' }[row.kind]);
}

function valueLabel(d: SetupDraft, row: SetupRow): string {
  const v = rowValue(d, row);
  switch (row.kind) {
    case 'who':
      return t(`home.${v}`);
    case 'level':
    case 'difficulty':
      return t(`aiLevels.${v}`);
    case 'co':
      return v ? coLabel(v) : t('home.noCo');
    case 'tag':
      return v ? coLabel(v) : t('home.noTag');
    case 'matchRules':
      return d.rules ? matchRulesValue(d.map, d.rules) : '';
    case 'rule':
      return d.rules ? matchRuleValue(d.rules, row.rule) : '';
    case 'fixBugs':
      return bugFixesValue(d.fixBugs, d.base);
    case 'bugFix':
      return bugSwitchValue(bugFixGroupState(d.fixBugs, row.group, d.base));
    case 'luckLock':
      return t(`setup.${v}`);
  }
}

/** Keys: ↑ ↓ choose a line, ← → change its value, A presses an entry or a button, B goes back a page then closes. */
export class SetupSheet {
  private items: Item[] = [];
  private focus = 0;
  private page: Page = 'main';
  /** The page drawn last: another one starts from its top. */
  private drawn: Page = 'main';
  /** The page the bugs' submenu was opened from (the match rules' is only opened from the main one). */
  private bugsFrom: Page = 'main';
  /** The game in progress Play asked about (the bar shows the question until it is answered). */
  private asking: InProgressGame | null = null;

  constructor(
    private el: HTMLElement,
    private draft: SetupDraft,
    private opts: SheetOptions,
    private hooks: SheetHooks,
  ) {
    el.addEventListener('click', this.onClick);
    this.render();
    this.moveTo(this.lastItem(), false);
  }

  /** The hints for the plate while the window is open. */
  hints(): string {
    return hintsHtml(this.page === 'rules' ? ['move', 'back'] : ['move', 'change', 'ok', 'back']);
  }

  key(key: string): boolean {
    const n = this.items.length;
    const item = this.items[this.focus];
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      this.moveTo((this.focus + (key === 'ArrowDown' ? 1 : n - 1)) % n);
      // The rules are a page to read: the arrows scroll it.
      if (this.page === 'rules') this.body().scrollTop += (key === 'ArrowDown' ? 1 : -1) * 32;
    } else if ((key === 'ArrowLeft' || key === 'ArrowRight') && item && 'row' in item) {
      this.step(item.row, key === 'ArrowRight' ? 1 : -1);
    } else if (key === 'Enter' || key === ' ') {
      if (item && 'row' in item) this.step(item.row, 1);
      else if (item) this.press(item.action);
    } else if (key === 'Escape' || key === 'Backspace') {
      if (this.asking) this.press('keep');
      else if (this.page !== 'main') this.press('done');
      else this.hooks.close();
    }
    return true;
  }

  /** True for the window's own buttons (it handles their clicks). */
  owns(el: HTMLElement): boolean {
    return this.el.contains(el);
  }

  destroy(): void {
    this.el.classList.remove('asking');
    this.el.removeEventListener('click', this.onClick);
    this.el.innerHTML = '';
  }

  private body(): HTMLElement {
    return this.el.querySelector<HTMLElement>('.ew-sheetbody') ?? this.el;
  }

  /** The button at the bottom (Play, No under its question, or Back on the other pages): where the cursor starts. */
  private lastItem(): number {
    return this.items.length - 1;
  }

  /** The settings of the page: the short mission page has its difficulty only. */
  private pageRows(): SetupRow[] {
    if (this.page === 'match') return matchRuleRows();
    if (this.page === 'bugs') return bugFixRows(this.draft);
    return this.page === 'main' && this.opts.mission ? missionRows(this.draft) : setupRows(this.draft);
  }

  /** The entries under the settings, then the buttons at the bottom. */
  private pageActions(): { entries: SheetAction[]; buttons: SheetAction[] } {
    if (this.page !== 'main') return { entries: [], buttons: this.page === 'match' ? ['reset', 'done'] : ['done'] };
    const entries: SheetAction[] = [...(this.opts.mission ? ['advanced' as const] : []), ...(this.hooks.board ? ['board' as const] : []), 'rules'];
    if (!this.opts.playable) return { entries, buttons: [] };
    return { entries, buttons: this.asking ? ['replace', 'keep'] : ['play'] };
  }

  private render(): void {
    const { draft, opts } = this;
    const { entries, buttons } = this.pageActions();
    const rows = this.page === 'rules' ? [] : this.pageRows();
    this.items = [...rows.map((row) => ({ row })), ...entries.map((action) => ({ action })), ...buttons.map((action) => ({ action }))];
    const itemOf = (a: SheetAction) => this.items.findIndex((it) => 'action' in it && it.action === a);
    const entryHtml = (a: SheetAction) =>
      `<button class="ew-pick ew-entry" data-cmd="${a}" data-item="${itemOf(a)}"><span class="ew-picklabel">${esc(t(ACTION_LABELS[a]))}</span><i class="ew-arr"></i></button>`;
    let body: string;
    if (this.page === 'rules') {
      const { rules, exact } = rulesFor(draft.map, draft.base);
      body = rulesBodyHtml(rules, exact);
    } else if (this.page === 'match') {
      body = `<p class="ew-ptext">${esc(t('matchRules.note'))}</p>${rows.map((row) => this.rowHtml(rows, row)).join('')}`;
    } else if (this.page === 'bugs') {
      const switches = rows.map((row) => (row.kind === 'bugFix' ? notedHtml(this.rowHtml(rows, row), bugHelp(row.group, this.draft.base)) : ''));
      body = `<p class="ew-ptext">${esc(t('bugFix.note'))}</p>${switches.join('')}`;
    } else {
      const picker = (row: SetupRow) => this.rowHtml(rows, row);
      const settings = this.page === 'main' && opts.mission ? rows.map(picker).join('') : this.armiesHtml(rows, picker);
      const note = opts.note?.(draft);
      const notes = this.page === 'main' ? opts.notes : '';
      const warn = this.page === 'main' && !opts.playable ? `<p class="ew-warn">${esc(t('rom.notPlayable'))}</p>` : '';
      body = `${notes}${settings}${note ? `<p class="ew-ptext ew-dim" role="note">${esc(note)}</p>` : ''}${warn}${entries.map(entryHtml).join('')}`;
    }
    const bar = sheetBarHtml(buttons.map((action) => ({ action, item: itemOf(action) })), this.asking && replaceQuestion(this.asking));
    const heading = { advanced: 'setup.advanced', match: 'matchRules.title', bugs: 'bugFix.title' } as const;
    const title = this.page === 'main' || this.page === 'rules' ? opts.title : t(heading[this.page]);
    this.focus = Math.max(0, Math.min(this.focus, this.items.length - 1));
    const scroll = this.drawn === this.page ? (this.el.querySelector<HTMLElement>('.ew-sheetbody')?.scrollTop ?? 0) : 0;
    this.drawn = this.page;
    // Upright, the mission's preview above the window already shows its name (`.over-list`).
    const named = this.page === 'main' && opts.mission ? ' ew-named' : '';
    // The question makes the bar taller than the window's "more below" arrow allows for: the arrow waits for the answer.
    this.el.classList.toggle('asking', this.asking !== null);
    this.el.innerHTML = `<h2 class="ew-wintitle${named}">${esc(title)}</h2><div class="ew-sheetbody${this.page === 'rules' ? ' ew-rules' : ''}">${body}</div><div class="ew-sheetbar">${bar}</div>`;
    const box = this.body();
    box.scrollTop = scroll;
    box.addEventListener('scroll', () => markScroll(box), { passive: true });
    this.moveTo(this.focus, false);
    markScroll(box);
    this.hooks.changed();
  }

  private rowHtml(rows: SetupRow[], row: SetupRow): string {
    const k = rows.indexOf(row);
    const cls = row.kind === 'who' ? 'ew-armyline' : row.kind === 'matchRules' || row.kind === 'fixBugs' ? 'opens' : '';
    return pickerHtml(String(k), rowLabel(this.draft, row), valueLabel(this.draft, row), k === this.focus, cls);
  }

  /** The armies: one block of lines per army, in its colour, then the lines of the whole game (`GAME_ROW_HELP`). */
  private armiesHtml(rows: SetupRow[], picker: (row: SetupRow) => string): string {
    const armies = this.draft.map.players
      .map((p, i) => `<div class="ew-player" style="--army:${hex(this.hooks.armyColor(p.army))}">${rows.filter((r) => GAME_ROW_HELP[r.kind] === undefined && r.player === i).map(picker).join('')}</div>`)
      .join('');
    const game = rows.map((row) => {
      const help = GAME_ROW_HELP[row.kind];
      if (help === undefined) return '';
      return help === null ? picker(row) : notedHtml(picker(row), t(help));
    });
    return armies + game.join('');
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
      keepInView(this.body(), el.closest<HTMLElement>('.ew-noted') ?? el, 0, i === 0);
    }
    el.focus({ preventScroll: true });
  }

  private step(row: SetupRow, dir: 1 | -1): void {
    if (row.kind === 'matchRules' || row.kind === 'fixBugs') {
      this.hooks.sound('ui:confirm');
      if (row.kind === 'fixBugs') this.bugsFrom = this.page;
      return this.turnTo(row.kind === 'fixBugs' ? 'bugs' : 'match');
    }
    this.hooks.sound('ui:menuCursor');
    const rows = this.pageRows();
    // The lines of a submenu are alike but for what they set.
    const key = (r: SetupRow) => `${r.kind} ${r.player} ${r.kind === 'bugFix' ? r.group : r.kind === 'rule' ? r.rule : ''}`;
    const at = rows.findIndex((r) => key(r) === key(row));
    this.draft = stepRow(this.draft, row, dir);
    // A computer player gains a difficulty line: the focus stays on the same line.
    this.focus = at;
    this.render();
  }

  private press(action: SheetAction): void {
    this.hooks.sound(action === 'done' || action === 'keep' ? 'ui:close' : 'ui:confirm');
    if (action === 'play' || action === 'replace' || action === 'keep') this.answer(action);
    else if (action === 'board') this.hooks.board?.(this.draft);
    else if (action === 'reset') this.resetRules();
    else this.turnTo(action !== 'done' ? action : this.page === 'bugs' ? this.bugsFrom : 'main');
  }

  private resetRules(): void {
    this.draft = { ...this.draft, rules: matchRulesOf(this.draft.map) };
    this.render();
  }

  /** Another page of the window; back from one, the cursor returns to what led there. */
  private turnTo(page: Page): void {
    const from = this.page;
    this.asking = null;
    this.page = page;
    this.focus = 0;
    this.render();
    const at = this.items.findIndex((it) => ('action' in it ? it.action === from : it.row.kind === PAGE_ROW[from]));
    this.moveTo(at >= 0 ? at : 0, false);
  }

  /**
   * Play starts the game, unless a game is in progress: then the bar asks first (the cursor on
   * No), Yes starts it in place of that game, No puts Play back.
   */
  private answer(action: 'play' | 'replace' | 'keep'): void {
    const replacing = action === 'play' ? this.hooks.inProgress?.() ?? null : null;
    if (action === 'replace' || (action === 'play' && !replacing)) {
      this.asking = null;
      this.hooks.play(this.draft);
      return;
    }
    this.asking = replacing;
    this.render();
    this.moveTo(this.lastItem(), false);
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
      this.press(el.dataset.cmd as SheetAction);
      return;
    }
    // A tap on a line chooses it; a switch, and the line leading to them, act on it at once.
    const pick = target.closest<HTMLElement>('.ew-pick');
    if (!pick) return;
    this.moveTo(Number(pick.dataset.row));
    const item = this.items[this.focus];
    if (item && 'row' in item && ['matchRules', 'fixBugs', 'bugFix'].includes(item.row.kind)) this.step(item.row, 1);
  };
}
