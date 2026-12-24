/** The community maps' filters (sort, game, search): their small box above the maps' list, and how the cursor goes between both. */
import type { MapQuery } from '@awm/online';
import { t } from '../../i18n/index.js';
import { esc } from '../dom.js';
import type { Hint } from '../page.js';
import type { HeadBox } from '../setup/pick-screen.js';
import { ROW, type CursorList } from '../widgets/list.js';
import { BASES, SORTS, stepIn, type Query } from './windows.js';

const FILTERS = ['sort', 'base', 'search'] as const;
export type Filter = (typeof FILTERS)[number];
type Value = Exclude<Filter, 'search'>;

/** The box's height in logical pixels: its frame, then three rows upright, one band when wide (height is scarce there). */
export const filtersHeight = (tall: boolean) => 16 + (tall ? FILTERS.length : 1) * ROW;

/** What a key does around the filters; `list` rows are the maps' box's (`row` chosen out of `rows`). */
export type FilterMove =
  | { kind: 'filter'; at: Filter }
  | { kind: 'list'; row: number }
  | { kind: 'step'; at: Value; dir: 1 | -1 }
  | { kind: 'search' }
  | { kind: 'stay' };

/**
 * The cursor's way (`at`: its filter, null in the list). Upright the filters
 * are a column over the list, when wide a band (`last`: the one it comes back
 * to); both wrap with the list, so that ↑ and ↓ go round the whole screen.
 * Null: the key is left to the list and the screen.
 */
export function filterKey(key: string, at: Filter | null, { tall, row, rows, last }: { tall: boolean; row: number; rows: number; last: Filter }): FilterMove | null {
  const to = (f: Filter): FilterMove => ({ kind: 'filter', at: f });
  if (at === null) {
    if (key === 'ArrowUp' && row === 0) return to(tall ? 'search' : last);
    if (key === 'ArrowDown' && row === rows - 1) return to(tall ? 'sort' : last);
    return null;
  }
  const i = FILTERS.indexOf(at);
  const beside = (dir: 1 | -1) => to(FILTERS[(i + dir + FILTERS.length) % FILTERS.length] ?? at);
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    const dir = key === 'ArrowDown' ? 1 : -1;
    // Upright the next filter of the column; past its ends, and from the band, the list.
    if (tall && FILTERS[i + dir]) return beside(dir);
    if (rows) return { kind: 'list', row: dir > 0 ? 0 : rows - 1 };
    return tall ? beside(dir) : { kind: 'stay' };
  }
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const dir = key === 'ArrowRight' ? 1 : -1;
    if (!tall) return beside(dir);
    return at === 'search' ? null : { kind: 'step', at, dir };
  }
  if (key === 'Enter' || key === ' ') return at === 'search' ? { kind: 'search' } : { kind: 'step', at, dir: 1 };
  return key === 'Home' || key === 'End' ? { kind: 'stay' } : null;
}

const arrow = (dir: 1 | -1) => `<i class="ew-step" data-cmd="step" data-step="${dir}" aria-hidden="true"><i class="ew-arr${dir < 0 ? ' l' : ''}"></i></i>`;
const cursor = '<i class="ew-cursor" aria-hidden="true"></i>';

/** The three filters; `at`: the one under the cursor. The labels stay in `aria-label` when a narrow band hides them. */
export function filtersHtml(query: Query, at: Filter | null): string {
  const item = (f: Filter) => `class="ew-item ew-filter ew-filter-${f}${f === at ? ' on' : ''}" data-f="${f}" tabindex="-1"${f === at ? ' aria-current="true"' : ''}`;
  const value = (f: Value, label: string, text: string) =>
    `<div ${item(f)} role="button" aria-label="${esc(`${label}: ${text}`)}">${cursor}<span class="ew-name">${esc(label)}</span><span class="ew-pickval">${arrow(-1)}<output>${esc(text)}</output>${arrow(1)}</span></div>`;
  const game = (base: MapQuery['base']) => (base ? t(`gamesShort.${base}`) : t('online.anyGame'));
  const words = query.text ? `<span class="ew-count">“${esc(query.text)}”</span>` : '';
  const search = t('online.searchRow');
  return `<div class="ew-filters">${value('sort', t('online.sortBy'), t(`online.sort.${query.sort}`))}${value('base', t('home.baseGame'), game(query.base || undefined))}<button ${item('search')} data-cmd="search" aria-label="${esc(query.text ? `${search} “${query.text}”` : search)}">${cursor}<span class="ew-name ew-action">${esc(search)}</span>${words}</button></div>`;
}

/**
 * A band too narrow for its texts (German, a small screen) drops whole labels
 * rather than cutting or shrinking them: the game's, then the sort's, then the
 * search's when the words searched say what it is.
 */
function fitBand(el: HTMLElement): void {
  const row = el.querySelector<HTMLElement>('.ew-filters');
  if (!row) return;
  const drops = ['no-game', 'no-sort', ...(row.querySelector('.ew-count') ? ['no-search'] : [])];
  row.classList.remove(...drops);
  for (const drop of drops) {
    if (row.scrollWidth <= row.clientWidth) return;
    row.classList.add(drop);
  }
}

interface FilterHooks {
  list: CursorList;
  /** Whether the tab on view has filters. */
  shown(): boolean;
  /** The maps listed, null while unknown. */
  found(): number | null;
  query(): Query;
  /** The sort or the game was stepped. */
  change(query: Query): void;
  search(): void;
  /** The cursor or the box changed: the preview and the hints follow. */
  moved(): void;
  sound(use: string): void;
}

/** The filters' box on screen: it holds which of it and the list has the screen's one cursor. */
export class FilterBox implements HeadBox {
  private at: Filter | null = 'sort';
  private last: Filter = 'sort';
  /** The cursor was placed by the first results or by the player: later results leave it where it is. */
  private settled = false;
  private tall = false;
  private touch = false;

  constructor(private el: HTMLElement, private hooks: FilterHooks) {
    el.addEventListener('pointerdown', (e) => (this.touch = e.pointerType !== 'mouse'));
    el.addEventListener('pointermove', (e) => {
      const f = e.pointerType === 'mouse' ? this.filterOf(e) : null;
      if (f) this.choose(f);
    });
    el.addEventListener('click', this.onClick);
    // The band's labels are measured again once the console font is there.
    void document.fonts?.ready.then(() => fitBand(el));
  }

  /** The filter under the cursor, null when it is in the list (or there are no filters). */
  get focus(): Filter | null {
    return this.hooks.shown() ? this.at : null;
  }

  height(tall: boolean): number {
    return this.hooks.shown() ? filtersHeight(tall) : 0;
  }

  /** As on arriving: the cursor waits for the results to choose between the first map and the first filter. */
  reset(): void {
    this.at = 'sort';
    this.settled = false;
  }

  /** The pointer chose a row of the list: the cursor is there. */
  leave(): void {
    this.settled = true;
    this.at = null;
    this.mark(false);
    this.hooks.moved();
  }

  draw(tall: boolean, grab: boolean): void {
    this.tall = tall;
    if (!this.hooks.shown()) {
      this.el.innerHTML = '';
      return;
    }
    const found = this.hooks.found();
    if (!this.settled && found !== null) {
      this.settled = true;
      if (found) this.at = null;
    }
    // An empty list (loading, an error) cannot hold the cursor.
    if (!this.hooks.list.length) this.at ??= 'sort';
    const focused = this.el.contains(document.activeElement);
    this.el.innerHTML = filtersHtml(this.hooks.query(), this.at);
    fitBand(this.el);
    if (this.at) this.mark(grab || focused);
    else if (grab) this.hooks.list.select(this.hooks.list.index, false);
    this.hooks.moved();
  }

  key(key: string): boolean {
    if (!this.hooks.shown()) return false;
    const { list, sound } = this.hooks;
    const move = filterKey(key, this.at, { tall: this.tall, row: list.index, rows: list.length, last: this.last });
    if (!move) return false;
    this.settled = true;
    if (move.kind === 'filter') this.choose(move.at);
    else if (move.kind === 'list') {
      sound('ui:menuCursor');
      this.at = null;
      this.mark(false);
      list.select(move.row, false);
      this.hooks.moved();
    } else if (move.kind === 'step') this.step(move.at, move.dir);
    else if (move.kind === 'search') this.hooks.search();
    return true;
  }

  /** The hints for where the cursor is; null in the list (the screen's own). */
  hints(): Hint[] | null {
    if (!this.focus) return null;
    // The plate has no room for "tabs" after the longer hints in every language (L / R still change them).
    if (!this.tall) return ['steer', 'ok', 'back'];
    return this.focus === 'search' ? ['move', 'ok', 'back', 'tabs'] : ['move', 'change', 'ok', 'back'];
  }

  private step(f: Value, dir: 1 | -1): void {
    const q = this.hooks.query();
    this.hooks.change(f === 'sort' ? { ...q, sort: stepIn(SORTS, q.sort, dir) } : { ...q, base: stepIn(BASES, q.base, dir) });
  }

  private choose(f: Filter): void {
    this.settled = true;
    if (f === this.at) return;
    this.hooks.sound('ui:menuCursor');
    this.at = this.last = f;
    this.mark(true);
    this.hooks.moved();
  }

  private mark(grab: boolean): void {
    if (this.at) this.hooks.list.rest();
    this.el.querySelectorAll<HTMLElement>('.ew-filter').forEach((b) => {
      const on = b.dataset.f === this.at;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
      if (on && grab) b.focus({ preventScroll: true });
    });
  }

  private filterOf(e: Event): Filter | null {
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-f]')?.dataset.f;
    return FILTERS.find((f) => f === id) ?? null;
  }

  /** As on the list: the mouse acts at once, a finger chooses first; an arrow steps straight away. */
  private onClick = (e: MouseEvent) => {
    const f = this.filterOf(e);
    if (!f) return;
    const step = (e.target as HTMLElement).closest<HTMLElement>('[data-step]');
    const chosen = f === this.at;
    this.choose(f);
    if (step && f !== 'search') this.step(f, Number(step.dataset.step) < 0 ? -1 : 1);
    else if (this.touch && !chosen) return;
    else if (f === 'search') this.hooks.search();
    else this.step(f, 1);
  };
}
