/**
 * A console window to fill in over a pick screen (signing in, publishing a
 * map, a shared map's page): blocks of text, value pickers changed by ← →,
 * real text fields (a phone's keyboard needs them) and the buttons along the
 * bottom. ↑ ↓ choose a line, A presses, B closes; in a text field, Enter
 * presses the field's button and ↑ ↓ leave it.
 */
import { esc } from '../dom.js';
import { hintsHtml, type Hint } from '../page.js';
import { keepInView, markScroll } from './list.js';
import { notedHtml, pickerHtml, tabsHtml } from './parts.js';

export type FormLine =
  /** Already escaped. */
  | { kind: 'text'; html: string }
  /**
   * `opens`: A or a click opens a window of its own (only the right arrow is drawn, as a way in).
   * `note`: a line of help under it. `tap`: a tap anywhere on the line steps it, as A does.
   */
  | { kind: 'pick'; id: string; label: string; value: string; opens?: boolean; note?: string; tap?: boolean }
  | {
      kind: 'field';
      id: string;
      label: string;
      value: string;
      max: number;
      type?: 'text' | 'email' | 'search' | 'code' | 'invite';
      /** A text area of this many lines. */
      lines?: number;
      placeholder?: string;
      /** The button Enter presses (default: the first primary one). */
      submit?: string;
    };

export interface FormButton {
  /** Also the button's `data-cmd`. */
  id: string;
  label: string;
  primary?: boolean;
  /** Drawn greyed, and pressing it does nothing; the cursor still reaches it, so ← → stay as they are. */
  disabled?: boolean;
}

export interface FormSpec {
  title: string;
  /** Pages of one window, under its title: L / R or a tap turn them (the `tab` hook gives the new lines). */
  tabs?: { tabs: { id: string; label: string }[]; current: string };
  lines: FormLine[];
  buttons: FormButton[];
  /** A line of news above the lines (an error, "sent"). */
  status?: string;
  /** The line or button chosen first (default: the first field, else the first primary button). */
  focus?: string;
}

/** The lines and buttons most windows are made of. */
export const textLine = (html: string): FormLine => ({ kind: 'text', html });
export const paraLine = (s: string, cls = 'ew-ptext') => textLine(`<p class="${cls}">${esc(s)}</p>`);
export const formButton = (id: string, label: string, primary = false): FormButton => ({ id, label, primary });

interface FormHooks {
  step(id: string, dir: 1 | -1): void;
  tab?(id: string): void;
  /** A button was pressed; `values` holds every field's text by id. */
  press(id: string, values: Record<string, string>): void;
  close(): void;
  sound(use: string): void;
  /** Drawn again: the hints may have changed. */
  changed(): void;
}

/** The lines and buttons the cursor stops on, in order. */
type Item = { kind: 'pick' | 'field' | 'button'; id: string };

const FIELD_TYPES = { text: 'text', email: 'email', search: 'search', code: 'text', invite: 'text' } as const;

/** What each kind of field tells the phone's keyboard (an invitation code: capitals, no suggestions, no saved values). */
const FIELD_ATTRS = {
  text: '',
  email: ' autocomplete="email"',
  search: '',
  code: ' inputmode="numeric" autocomplete="one-time-code"',
  invite: ' autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false"',
} as const;

function fieldHtml(line: Extract<FormLine, { kind: 'field' }>, k: number): string {
  const common = `class="ew-input" name="${esc(line.id)}" maxlength="${line.max}" aria-label="${esc(line.label)}"${line.placeholder ? ` placeholder="${esc(line.placeholder)}"` : ''}`;
  const type = line.type ?? 'text';
  const control = line.lines
    ? `<textarea ${common} rows="${line.lines}">${esc(line.value)}</textarea>`
    : `<input ${common} type="${FIELD_TYPES[type]}" value="${esc(line.value)}"${FIELD_ATTRS[type]}>`;
  return `<label class="ew-field" data-item="${k}"><span class="ew-picklabel">${esc(line.label)}</span>${control}</label>`;
}

/**
 * The title, and under it the tabs; beside it when the screen is wide (style sheet), where a long
 * title is cut: the whole of it is then its tooltip.
 */
function headHtml({ title, tabs }: FormSpec): string {
  if (!tabs) return `<h2 class="ew-wintitle">${esc(title)}</h2>`;
  return `<div class="ew-formtop"><h2 class="ew-wintitle" title="${esc(title)}">${esc(title)}</h2><div class="ew-formtabs">${tabsHtml(tabs.tabs, tabs.current)}</div></div>`;
}

export class FormWindow {
  private items: Item[] = [];
  private focus = 0;

  constructor(
    private el: HTMLElement,
    private spec: FormSpec,
    private hooks: FormHooks,
  ) {
    el.addEventListener('click', this.onClick);
    el.addEventListener('keydown', this.onFieldKey);
    el.addEventListener('focusin', this.onFocusIn);
    this.render();
    this.moveTo(this.firstFocus(), false);
  }

  /**
   * New lines (a value changed, an answer came): the text typed and the line
   * chosen are kept. Another window or tab (its title, tab or first line
   * changed) starts on its own first line.
   */
  update(spec: FormSpec): void {
    const typed = this.values();
    const same = spec.title === this.spec.title && spec.tabs?.current === this.spec.tabs?.current && spec.focus === this.spec.focus;
    const id = this.items[this.focus]?.id;
    this.spec = { ...spec, lines: spec.lines.map((l) => (l.kind === 'field' && l.id in typed ? { ...l, value: typed[l.id] ?? l.value } : l)) };
    this.render(same);
    const at = same ? this.items.findIndex((it) => it.id === id) : -1;
    this.moveTo(at >= 0 ? at : this.firstFocus(), false);
  }

  /** The line the window starts on: the one asked, else the first field, else the first primary button. */
  private firstFocus(): number {
    const { spec } = this;
    const first = spec.focus ?? this.items.find((it) => it.kind === 'field')?.id ?? spec.buttons.find((b) => b.primary)?.id;
    return Math.max(0, this.items.findIndex((it) => it.id === first));
  }

  values(): Record<string, string> {
    const out: Record<string, string> = {};
    this.el.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.ew-input').forEach((f) => (out[f.name] = f.value));
    return out;
  }

  hints(): string {
    const change: Hint[] = this.spec.lines.some((l) => l.kind === 'pick') ? ['change'] : [];
    return hintsHtml(['move', ...change, 'ok', 'back', ...(this.spec.tabs ? (['tabs'] as const) : [])]);
  }

  /** Keys of the screen (a text field keeps its own: `onFieldKey`). */
  key(key: string): boolean {
    const n = this.items.length;
    const item = this.items[this.focus];
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (n) this.moveTo((this.focus + (key === 'ArrowDown' ? 1 : n - 1)) % n);
    } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const dir = key === 'ArrowRight' ? 1 : -1;
      if (item?.kind === 'pick') this.step(item.id, dir);
      else if (item?.kind === 'button') this.moveButton(dir);
    } else if (key === 'Enter' || key === ' ') {
      if (item?.kind === 'pick') this.step(item.id, 1);
      else if (item?.kind === 'button') this.press(item.id);
      else if (item) this.moveTo(this.focus, false);
    } else if (key === 'PageUp' || key === 'PageDown') this.turnTab(key === 'PageDown' ? 1 : -1);
    else if (key === 'Escape' || key === 'Backspace') this.hooks.close();
    return true;
  }

  owns(el: HTMLElement): boolean {
    return this.el.contains(el);
  }

  destroy(): void {
    this.el.removeEventListener('click', this.onClick);
    this.el.removeEventListener('keydown', this.onFieldKey);
    this.el.removeEventListener('focusin', this.onFocusIn);
    this.el.innerHTML = '';
  }

  private body(): HTMLElement {
    return this.el.querySelector<HTMLElement>('.ew-sheetbody') ?? this.el;
  }

  /** `keepScroll`: the same window drawn again stays where it was scrolled. */
  private render(keepScroll = false): void {
    const { spec } = this;
    this.items = [];
    const add = (kind: Item['kind'], id: string) => this.items.push({ kind, id }) - 1;
    const lines = spec.lines
      .map((line) => {
        if (line.kind === 'text') return line.html;
        const k = add(line.kind, line.id);
        if (line.kind === 'field') return fieldHtml(line, k);
        const picker = pickerHtml(String(k), line.label, line.value, false, line.opens ? 'opens' : '');
        return line.note ? notedHtml(picker, line.note) : picker;
      })
      .join('');
    const status = spec.status ? `<p class="ew-ptext ew-status" role="status">${esc(spec.status)}</p>` : '';
    const bar = spec.buttons
      .map(
        (b) =>
          `<button class="ew-cmd${b.primary ? ' primary' : ''}" data-cmd="${esc(b.id)}" data-item="${add('button', b.id)}"${b.disabled ? ' aria-disabled="true"' : ''}>${esc(b.label)}</button>`,
      )
      .join('');
    const scroll = keepScroll ? this.body().scrollTop : 0;
    const tab = spec.tabs ? ` data-tab="${esc(spec.tabs.current)}"` : '';
    this.el.innerHTML = `${headHtml(spec)}<div class="ew-sheetbody ew-form"${tab}>${status}${lines}</div><div class="ew-sheetbar">${bar}</div>`;
    const box = this.body();
    box.scrollTop = scroll;
    box.addEventListener('scroll', () => markScroll(box), { passive: true });
    markScroll(box);
    this.hooks.changed();
  }

  /** The element of item `i`: a picker's line, a field's label, a button. */
  private itemEl(i: number): HTMLElement | null {
    return this.el.querySelector<HTMLElement>(this.items[i]?.kind === 'pick' ? `.ew-pick[data-row="${i}"]` : `[data-item="${i}"]`);
  }

  /** Puts the cursor on a line or button by its id (back from a window it led to). */
  focusOn(id: string): void {
    const at = this.items.findIndex((it) => it.id === id);
    if (at >= 0) this.moveTo(at, false);
  }

  private moveTo(i: number, sound = true): void {
    if (sound && i !== this.focus) this.hooks.sound('ui:menuCursor');
    this.focus = i;
    this.el.querySelectorAll<HTMLElement>('.ew-pick, .ew-field, .ew-cmd').forEach((e) => e.classList.remove('on'));
    const el = this.itemEl(i);
    if (!el) return;
    el.classList.add('on');
    if (!el.classList.contains('ew-cmd')) keepInView(this.body(), el.closest<HTMLElement>('.ew-noted') ?? el, 0, i === 0);
    const target = el.querySelector<HTMLElement>('.ew-input') ?? el;
    if (target === el && el.classList.contains('ew-pick')) el.tabIndex = -1;
    target.focus({ preventScroll: true });
  }

  /** ← → among the buttons along the bottom. */
  private moveButton(dir: number): void {
    const first = this.items.findIndex((it) => it.kind === 'button');
    const n = this.items.length - first;
    this.moveTo(first + ((this.focus - first + dir + n) % n));
  }

  /** L / R: the next or previous tab, wrapping. */
  private turnTab(dir: 1 | -1): void {
    const { tabs, current } = this.spec.tabs ?? { tabs: [], current: '' };
    const next = tabs[(tabs.findIndex((tab) => tab.id === current) + dir + tabs.length) % tabs.length];
    if (next) this.pickTab(next.id);
  }

  private pickTab(id: string): void {
    this.hooks.sound('ui:menuCursor');
    this.hooks.tab?.(id);
  }

  private step(id: string, dir: 1 | -1): void {
    this.hooks.sound('ui:menuCursor');
    this.hooks.step(id, dir);
  }

  private press(id: string): void {
    if (this.spec.buttons.some((b) => b.id === id && b.disabled)) return;
    this.hooks.sound('ui:confirm');
    this.hooks.press(id, this.values());
  }

  private onClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement;
    const el = target.closest<HTMLElement>('[data-cmd]');
    if (el?.dataset.cmd === 'tab') {
      // The window is drawn again here: the screen could no longer tell that the tap was in it, and would turn its own tabs.
      e.stopPropagation();
      this.pickTab(el.dataset.id ?? '');
    } else if (el?.dataset.cmd === 'step') {
      const i = Number(el.dataset.id);
      const item = this.items[i];
      if (item?.kind !== 'pick') return;
      this.moveTo(i, false);
      this.step(item.id, Number(el.dataset.step) < 0 ? -1 : 1);
    } else if (el?.dataset.item !== undefined) {
      this.focus = Number(el.dataset.item);
      this.press(el.dataset.cmd ?? '');
    } else {
      // A tap on a line chooses it.
      const pick = target.closest<HTMLElement>('.ew-pick');
      if (!pick) return;
      const i = Number(pick.dataset.row);
      this.moveTo(i);
      const id = this.items[i]?.id;
      if (id !== undefined && this.spec.lines.some((l) => l.kind === 'pick' && l.id === id && l.tap)) this.step(id, 1);
    }
  };

  /** The keyboard's handler leaves text fields alone: Enter, Escape and ↑ ↓ are caught here. */
  private onFieldKey = (e: KeyboardEvent) => {
    const field = (e.target as HTMLElement).closest<HTMLElement>('.ew-field');
    if (!field) return;
    const multiline = e.target instanceof HTMLTextAreaElement;
    if (e.key === 'Escape') this.hooks.close();
    else if (e.key === 'Enter' && !multiline) {
      const line = this.spec.lines.find((l) => l.kind === 'field' && l.id === this.items[this.focus]?.id);
      const submit = (line?.kind === 'field' && line.submit) || this.spec.buttons.find((b) => b.primary)?.id;
      if (submit) this.press(submit);
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !multiline) this.key(e.key);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  /** A tap or Tab into a field makes it the chosen line. */
  private onFocusIn = (e: FocusEvent) => {
    const field = (e.target as HTMLElement).closest<HTMLElement>('.ew-field');
    if (!field || Number(field.dataset.item) === this.focus) return;
    this.focus = Number(field.dataset.item);
    this.el.querySelectorAll<HTMLElement>('.ew-pick, .ew-field, .ew-cmd').forEach((x) => x.classList.toggle('on', x === field));
  };
}
