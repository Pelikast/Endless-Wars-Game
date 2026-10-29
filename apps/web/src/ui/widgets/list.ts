/** A console list: 16-pixel rows, the brass cursor, scrolled to keep the chosen row in view. */
import { esc } from '../dom.js';

/** Height of a row in logical pixels (32 CSS pixels or more on phones: a comfortable finger). */
export const ROW = 16;

/**
 * The first row in view so that row `index` shows: scrolls as little as
 * possible from `first`, keeping one row of context above and below when
 * the list shows four rows or more.
 */
export function firstInView(index: number, first: number, visible: number, count: number): number {
  if (count <= visible) return 0;
  const margin = visible >= 4 ? 1 : 0;
  let f = first;
  if (index - margin < f) f = index - margin;
  if (index + margin > f + visible - 1) f = index + margin - visible + 1;
  return Math.max(0, Math.min(count - visible, f));
}

/** Shows the arrows telling there is more above or below a scrolled box (classes on its window). */
export function markScroll(box: HTMLElement): void {
  const win = box.parentElement;
  win?.classList.toggle('more-up', box.scrollTop > 1);
  win?.classList.toggle('more-down', box.scrollTop + box.clientHeight < box.scrollHeight - 1);
}

/** Scrolls `box` (never its ancestors) so that `el` shows. */
export function keepInView(box: HTMLElement, el: HTMLElement): void {
  const top = el.offsetTop - box.offsetTop;
  if (top < box.scrollTop) box.scrollTop = top;
  else if (top + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top + el.offsetHeight - box.clientHeight;
}

/** One row: its inner html (already escaped) and extra classes. */
export interface ListRow {
  html: string;
  cls?: string;
  /** `data-cmd` of the row's button, for rows the tests look for (`newMap`). */
  cmd?: string;
}

/**
 * The rows of a `<ul class="ew-list">` with the cursor. Up / down move it
 * (wrapping), Home / End jump; a finger or the wheel scrolls the list
 * freely. With a mouse, hovering chooses and a click opens; with a finger,
 * a first tap chooses and a tap on the chosen row opens, as on a console's
 * touch screen.
 */
export class CursorList {
  index = 0;
  private count = 0;
  private first = 0;
  private touch = false;

  constructor(
    private ul: HTMLElement,
    private hooks: { select(i: number): void; open(i: number): void; sound(use: string): void },
  ) {
    ul.addEventListener('pointerdown', (e) => (this.touch = e.pointerType !== 'mouse'));
    ul.addEventListener('pointermove', this.onHover);
    ul.addEventListener('click', this.onClick);
    ul.addEventListener('scroll', () => this.marks(), { passive: true });
  }

  /** New rows; the cursor goes to `index` (kept in range). */
  setRows(rows: ListRow[], index: number): void {
    this.count = rows.length;
    this.first = 0;
    this.ul.scrollTop = 0;
    this.ul.innerHTML =
      rows.map((r, i) => `<li><button class="ew-item ${r.cls ?? ''}" role="option" data-i="${i}"${r.cmd ? ` data-cmd="${esc(r.cmd)}"` : ''}>${r.html}</button></li>`).join('') +
      '<i class="ew-cursor" aria-hidden="true"></i>';
    this.select(Math.max(0, Math.min(rows.length - 1, index)), false);
  }

  /** Keyboard and gamepad; false for keys the list leaves to the screen. */
  key(key: string): boolean {
    const n = this.count;
    if (!n) return false;
    if (key === 'ArrowDown') this.select((this.index + 1) % n);
    else if (key === 'ArrowUp') this.select((this.index + n - 1) % n);
    else if (key === 'Home') this.select(0);
    else if (key === 'End') this.select(n - 1);
    else if (key === 'Enter' || key === ' ') this.hooks.open(this.index);
    else return false;
    return true;
  }

  /** Moves the cursor; `scroll` false when the pointer chose (the row is in view, the list must not move under it). */
  select(i: number, sound = true, scroll = true): void {
    if (i < 0 || i >= this.count) return;
    if (sound && i !== this.index) this.hooks.sound('ui:menuCursor');
    this.index = i;
    const buttons = this.ul.querySelectorAll<HTMLElement>('.ew-item');
    buttons.forEach((b, k) => {
      b.classList.toggle('on', k === i);
      b.setAttribute('aria-selected', String(k === i));
    });
    const cursor = this.ul.querySelector<HTMLElement>('.ew-cursor');
    if (cursor) cursor.style.top = `calc(var(--k) * ${i * ROW + 4})`;
    if (scroll) this.scrollTo();
    buttons[i]?.focus({ preventScroll: true });
    this.hooks.select(i);
  }

  /** Keeps the chosen row in view (after a new layout too). */
  scrollTo(): void {
    const row = this.ul.querySelector<HTMLElement>('li')?.offsetHeight ?? 0;
    if (!row) return;
    const visible = Math.max(1, Math.floor(this.ul.clientHeight / row));
    // The finger may have scrolled since: start from what is in view now.
    this.first = firstInView(this.index, Math.round(this.ul.scrollTop / row), visible, this.count);
    this.ul.scrollTop = this.first * row;
    this.marks();
  }

  private marks(): void {
    markScroll(this.ul);
  }

  private rowOf(e: Event): number | null {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
    return b ? Number(b.dataset.i) : null;
  }

  private onClick = (e: MouseEvent) => {
    const i = this.rowOf(e);
    if (i === null) return;
    // A button drawn inside the row (the arrows of a value) is the screen's: the row is only chosen.
    const inner = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]');
    if (inner && !inner.dataset.i) {
      this.select(i, true, false);
      return;
    }
    if (this.touch && i !== this.index) this.select(i, true, false);
    else {
      this.select(i, false, false);
      this.hooks.open(i);
    }
  };

  private onHover = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    const i = this.rowOf(e);
    if (i !== null && i !== this.index) this.select(i, true, false);
  };
}
