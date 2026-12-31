/**
 * The setup window opened on a mission or a map: what to know before
 * playing, the settings (value pickers), entries to the other pages
 * (leaderboard, rules) and Play. Its first page holds what stays on the
 * mission's leaderboard (difficulty, the player's own CO, the original's
 * bugs); everything that takes the game off it is on one custom page (who
 * plays each army, the COs, the match rules), whose lines at fault show in
 * gold. Above the buttons, the window says whether the game is ranked.
 * When a game is in progress, Play first asks whether to replace it (the
 * device keeps one game: Continue's).
 */
import type { MissionContent } from '@awm/online';
import type { InProgressGame } from '../../game/in-progress.js';
import { customised, resetDraft, unrankingRow } from '../../game/setup-changes.js';
import { bugFixRows, missionRows, setupRows, stepRow, type SetupDraft, type SetupRow } from '../../game/setup-draft.js';
import { challengeName } from '../daily/label.js';
import { t } from '../../i18n/index.js';
import { rulesFor } from '../../game/session.js';
import type { MissionRunState } from '../../online/mission-runs.js';
import { esc, hex } from '../dom.js';
import { rulesBodyHtml } from '../game/rules-sheet.js';
import { hintsHtml } from '../page.js';
import type { Question } from '../widgets/choice.js';
import { keepInView, markScroll } from '../widgets/list.js';
import { notedHtml, pickerHtml } from '../widgets/parts.js';
import { bugHelp } from './bug-fixes.js';
import { rankStatus, stateNote, type RankStatus } from './rank-status.js';
import { rowLabel, valueLabel } from './row-text.js';

/**
 * Entries to the window's other pages, the leaderboard, Play (and its question's answers), the custom page's
 * return to the mission's own setup, and the button that comes back.
 */
type SheetAction = 'board' | 'rules' | 'play' | 'replace' | 'keep' | 'reset' | 'done';
type Page = 'main' | 'custom' | 'rules' | 'bugs';

/** The line that leads to each page reached by a line of the settings. */
const PAGE_ROW: Partial<Record<Page, SetupRow['kind']>> = { custom: 'custom', bugs: 'fixBugs' };

export interface SheetOptions {
  title: string;
  /** Html shown above the settings (objectives, warnings), already escaped. */
  notes: string;
  playable: boolean;
  /** The mission as its ROM sets it up: what "Reset all" puts back and "Changed" is measured against. */
  original: SetupDraft;
  /** The mission's leaderboard (absent: none): what counts for it, and whether a game can be sent at once. */
  ranking?: { content: MissionContent; state(): MissionRunState };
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
  board: 'missionBoard.open',
  rules: 'home.viewRules',
  play: 'home.play',
  replace: 'replaceGame.yes',
  keep: 'replaceGame.no',
  reset: 'setup.resetAll',
  done: 'mainMenu.back',
};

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

/** Keys: ↑ ↓ choose a line, ← → change its value, A presses an entry or a button, B goes back a page then closes. */
export class SetupSheet {
  private items: Item[] = [];
  private focus = 0;
  private page: Page = 'main';
  /** The page drawn last: another one starts from its top. */
  private drawn: Page = 'main';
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

  /** The CO slots the mission's leaderboard leaves to the player. */
  private get free(): readonly number[] {
    return this.opts.ranking?.content.coChoice ?? [];
  }

  private pageRows(): SetupRow[] {
    if (this.page === 'bugs') return bugFixRows(this.draft);
    return this.page === 'main' ? missionRows(this.draft, this.free) : setupRows(this.draft);
  }

  /** The entries under the settings, then the buttons at the bottom. */
  private pageActions(): { entries: SheetAction[]; buttons: SheetAction[] } {
    if (this.page !== 'main') return { entries: [], buttons: this.page === 'custom' ? ['reset', 'done'] : ['done'] };
    const entries: SheetAction[] = [...(this.hooks.board ? ['board' as const] : []), 'rules'];
    if (!this.opts.playable) return { entries, buttons: [] };
    return { entries, buttons: this.asking ? ['replace', 'keep'] : ['play'] };
  }

  /** What the leaderboard makes of the game as set up, on the two pages that set it up; null without one. */
  private status(): RankStatus | null {
    const { ranking } = this.opts;
    return ranking && (this.page === 'main' || this.page === 'custom') ? rankStatus(this.draft, ranking.content, ranking.state()) : null;
  }

  private render(): void {
    const { entries, buttons } = this.pageActions();
    const rows = this.page === 'rules' ? [] : this.pageRows();
    this.items = [...rows.map((row) => ({ row })), ...entries.map((action) => ({ action })), ...buttons.map((action) => ({ action }))];
    this.focus = Math.max(0, Math.min(this.focus, this.items.length - 1));
    const status = this.status();
    const body = this.contentHtml(rows, entries, status);
    const scroll = this.drawn === this.page ? (this.el.querySelector<HTMLElement>('.ew-sheetbody')?.scrollTop ?? 0) : 0;
    this.drawn = this.page;
    // Upright, the mission's preview above the window already shows its name (`.over-list`).
    const named = this.page === 'main' ? ' ew-named' : '';
    const title = this.page === 'custom' ? t('setup.customise') : this.page === 'bugs' ? t('bugFix.title') : this.opts.title;
    // The question makes the bar taller than the window's "more below" arrow allows for: the arrow waits for the answer.
    this.el.classList.toggle('asking', this.asking !== null);
    this.el.innerHTML = `<h2 class="ew-wintitle${named}">${esc(title)}</h2><div class="ew-sheetbody${this.page === 'rules' ? ' ew-rules' : ''}">${body}</div><div class="ew-sheetbar">${this.barHtml(buttons, status)}</div>`;
    const box = this.body();
    box.scrollTop = scroll;
    box.addEventListener('scroll', () => markScroll(box), { passive: true });
    this.moveTo(this.focus, false);
    markScroll(box);
    this.hooks.changed();
  }

  private itemOf(a: SheetAction): number {
    return this.items.findIndex((it) => 'action' in it && it.action === a);
  }

  /** The ranking's line (gone while Play asks its question), then the buttons. */
  private barHtml(buttons: SheetAction[], status: RankStatus | null): string {
    const line = status && !this.asking ? `<p class="ew-rankstate${status.ranked ? '' : ' off'}" role="status">${esc(status.text)}</p>` : '';
    return line + sheetBarHtml(buttons.map((action) => ({ action, item: this.itemOf(action) })), this.asking && replaceQuestion(this.asking));
  }

  private contentHtml(rows: SetupRow[], entries: SheetAction[], status: RankStatus | null): string {
    if (this.page === 'rules') {
      const { rules, exact } = rulesFor(this.draft.map, this.draft.base);
      return rulesBodyHtml(rules, exact);
    }
    const line = (row: SetupRow) => this.rowHtml(rows, row, status);
    if (this.page === 'custom') return this.customHtml(rows, line);
    if (this.page === 'bugs') {
      const switches = rows.map((row) => (row.kind === 'bugFix' ? notedHtml(line(row), bugHelp(row.group, this.draft.base)) : ''));
      return `<p class="ew-ptext">${esc(t('bugFix.note'))}</p>${switches.join('')}`;
    }
    // A ranked game that cannot be sent at once: what becomes of it, in full.
    const later = status?.ranked && this.opts.ranking ? stateNote(this.opts.ranking.state()) : null;
    const note = later ? `<p class="ew-ptext ew-dim" role="note">${esc(later)}</p>` : '';
    const warn = this.opts.playable ? '' : `<p class="ew-warn">${esc(t('rom.notPlayable'))}</p>`;
    const links = entries.map(
      (a) => `<button class="ew-pick ew-entry" data-cmd="${a}" data-item="${this.itemOf(a)}"><span class="ew-picklabel">${esc(t(ACTION_LABELS[a]))}</span><i class="ew-arr"></i></button>`,
    );
    return `${this.opts.notes}${rows.map(line).join('')}${note}${warn}${links.join('')}`;
  }

  /** One block of lines per army, in its colour, then the rules of the game, under their two headings. */
  private customHtml(rows: SetupRow[], line: (row: SetupRow) => string): string {
    const heading = (key: string) => `<h3 class="ew-subhead">${esc(t(key))}</h3>`;
    const ofArmy = (row: SetupRow) => row.kind !== 'rule' && row.kind !== 'luckLock';
    const armies = this.draft.map.players.map((p, i) => {
      const lines = rows.filter((r) => ofArmy(r) && r.player === i).map(line);
      return `<div class="ew-player" style="--army:${hex(this.hooks.armyColor(p.army))}">${lines.join('')}</div>`;
    });
    const rules = rows.filter((r) => !ofArmy(r)).map((row) => (row.kind === 'luckLock' ? notedHtml(line(row), t('setup.luckLockHelp')) : line(row)));
    return `${heading('setup.armies')}${armies.join('')}${rules.length ? heading('setup.rules') + rules.join('') : ''}`;
  }

  private rowHtml(rows: SetupRow[], row: SetupRow, status: RankStatus | null): string {
    const k = rows.indexOf(row);
    const changed = row.kind === 'custom' && customised(this.draft, this.opts.original, this.free);
    const cls = [
      row.kind === 'who' ? 'ew-armyline' : '',
      row.kind === 'custom' || row.kind === 'fixBugs' ? 'opens' : '',
      changed || (status && unrankingRow(this.draft, row, status.changes)) ? 'ew-unranking' : '',
      row.kind === 'custom' && !changed ? 'ew-plain' : '',
    ];
    return pickerHtml(String(k), rowLabel(this.draft, row, rows), valueLabel(this.draft, row, changed), k === this.focus, cls.filter(Boolean).join(' '));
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
    if (row.kind === 'custom' || row.kind === 'fixBugs') {
      this.hooks.sound('ui:confirm');
      return this.turnTo(row.kind === 'fixBugs' ? 'bugs' : 'custom');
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
    else if (action === 'reset') this.reset();
    else this.turnTo(action === 'done' ? 'main' : action);
  }

  /** The mission's own setup again; the cursor stays on the button, wherever the lines put it. */
  private reset(): void {
    this.draft = resetDraft(this.draft, this.opts.original, this.free);
    this.render();
    this.moveTo(this.itemOf('reset'), false);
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
    if (item && 'row' in item && ['custom', 'fixBugs', 'bugFix'].includes(item.row.kind)) this.step(item.row, 1);
  };
}
