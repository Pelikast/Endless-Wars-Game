/** A console list: 16-pixel rows, the brass cursor, scrolled to keep the chosen row in view. */
import { esc } from '../dom.js';

/** Height of a row in logical pixels (32 CSS pixels or more on phones: a comfortable finger). */
export const ROW = 16;

/**
 * The scroll offset that shows an item spanning `top`..`bottom` (content
 * coordinates) in a view `view` tall currently scrolled to `scroll`: as
 * little movement as possible (none when it already shows), keeping `margin`
 * of context on both sides when the view is at least four items tall.
 */
export function scrollToReveal(top: number, bottom: number, scroll: number, view: number, margin: number): number {
  const m = view >= 4 * (bottom - top) ? margin : 0;
  if (top - m < scroll) return Math.max(0, top - m);
  if (bottom + m > scroll + view) return Math.max(0, bottom + m - view);
  return scroll;
}

/** Shows the arrows telling there is more above or below a scrolled box (classes on its window). */
export function markScroll(box: HTMLElement): void {
  const win = box.parentElement;
  win?.classList.toggle('more-up', box.scrollTop > 1);
  win?.classList.toggle('more-down', box.scrollTop + box.clientHeight < box.scrollHeight - 1);
}

/**
 * Scrolls `box` (never its ancestors) so that `el` shows, with `margin` of context.
 * Measured with fractional rects: on phones `--k` is rarely whole, and the
 * rounded `offsetTop` / `offsetHeight` drift by several pixels over a long list,
 * leaving the last rows off screen. `first`: nothing to choose lies above `el`, so what does (a note)
 * shows too when both fit.
 */
export function keepInView(box: HTMLElement, el: HTMLElement, margin = 0, first = false): void {
  const b = box.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const top = r.top - b.top + box.scrollTop;
  if (first && top + r.height <= box.clientHeight) box.scrollTop = 0;
  else box.scrollTop = scrollToReveal(top, top + r.height, box.scrollTop, box.clientHeight, margin);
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
  private touch = false;
  /** The cursor is out of the list, in another box of the screen (`rest`). */
  private resting = false;

  constructor(
    private ul: HTMLElement,
    /** `point`: the pointer is about to choose a row (a cursor resting elsewhere comes back). */
    private hooks: { select(i: number): void; open(i: number): void; sound(use: string): void; point?(): void },
  ) {
    ul.addEventListener('pointerdown', (e) => (this.touch = e.pointerType !== 'mouse'));
    ul.addEventListener('pointermove', this.onHover);
    ul.addEventListener('click', this.onClick);
    ul.addEventListener('scroll', () => this.marks(), { passive: true });
  }

  get length(): number {
    return this.count;
  }

  /** Takes the cursor away (the screen's one cursor is elsewhere) until a row is selected again. */
  rest(): void {
    this.resting = true;
    this.ul.querySelectorAll<HTMLElement>('.ew-item').forEach((b) => {
      b.classList.remove('on');
      b.setAttribute('aria-selected', 'false');
    });
    const cursor = this.ul.querySelector<HTMLElement>('.ew-cursor');
    if (cursor) cursor.hidden = true;
  }

  /** New rows; the cursor goes to `index` (kept in range). */
  setRows(rows: ListRow[], index: number): void {
    this.count = rows.length;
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
    this.resting = false;
    const buttons = this.ul.querySelectorAll<HTMLElement>('.ew-item');
    buttons.forEach((b, k) => {
      b.classList.toggle('on', k === i);
      b.setAttribute('aria-selected', String(k === i));
    });
    const cursor = this.ul.querySelector<HTMLElement>('.ew-cursor');
    if (cursor) {
      cursor.hidden = false;
      cursor.style.top = `calc(var(--k) * ${i * ROW + 4})`;
    }
    if (scroll) this.scrollTo();
    buttons[i]?.focus({ preventScroll: true });
    this.hooks.select(i);
  }

  /** Keeps the chosen row in view (after a new layout too). */
  scrollTo(): void {
    const row = this.ul.querySelectorAll<HTMLElement>('li')[this.index];
    if (!row?.offsetHeight) return;
    keepInView(this.ul, row, row.getBoundingClientRect().height);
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
    const chosen = i === this.index && !this.resting;
    this.hooks.point?.();
    // A button drawn inside the row (the arrows of a value) is the screen's: the row is only chosen.
    const inner = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]');
    if (inner && !inner.dataset.i) {
      this.select(i, true, false);
      return;
    }
    if (this.touch && !chosen) this.select(i, true, false);
    else {
      this.select(i, false, false);
      this.hooks.open(i);
    }
  };

  private onHover = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    const i = this.rowOf(e);
    if (i === null || (i === this.index && !this.resting)) return;
    this.hooks.point?.();
    this.select(i, true, false);
  };
}
