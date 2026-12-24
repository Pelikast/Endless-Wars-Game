/**
 * A small window asking one question over a console screen (what to do
 * with a map, removing a ROM...), in place of the browser's dialogs: a
 * title, a line of text, the choices as buttons. ← → ↑ ↓ move, A presses,
 * B or a tap beside the window cancels. With a long `body` (the changes of a
 * new version), ↑ ↓ and L / R scroll it and ← → alone move among the buttons.
 */
import { esc } from '../dom.js';
import { hintsHtml } from '../page.js';
import { markScroll } from './list.js';

interface Choice {
  id: string;
  label: string;
  /** The brass button (the choice the question leads to). */
  primary?: boolean;
}

export interface Question {
  title: string;
  text?: string;
  choices: Choice[];
  /** Already escaped: a text that scrolls, between the title and the buttons. */
  body?: string;
  /** Width in logical pixels at most (multiple of 8). */
  width?: number;
  /** The choice under the cursor first (default: the first one). */
  focus?: string;
}

/** Width of the window in logical pixels, at most (multiple of 8). */
const WIDTH = 176;

const SCROLL_KEYS: Record<string, [boolean, 1 | -1]> = { ArrowUp: [false, -1], ArrowDown: [false, 1], PageUp: [true, -1], PageDown: [true, 1] };

export class ChoiceBox {
  private readonly el: HTMLElement;
  private readonly box: HTMLElement;
  private index: number;

  constructor(
    host: HTMLElement,
    private q: Question,
    private hooks: { pick(id: string | null): void; sound(use: string): void },
  ) {
    this.index = Math.max(0, q.choices.findIndex((c) => c.id === q.focus));
    this.el = document.createElement('div');
    this.el.className = 'ew-modal';
    const buttons = q.choices
      .map((c, i) => `<button class="ew-cmd${c.primary ? ' primary' : ''}" data-choice="${i}">${esc(c.label)}</button>`)
      .join('');
    this.el.innerHTML = `<section class="ew-box ew-choice" role="alertdialog" aria-modal="true" aria-label="${esc(q.title)}"><h2 class="ew-wintitle">${esc(q.title)}</h2>${
      q.text ? `<p class="ew-ctext">${esc(q.text)}</p>` : ''
    }${q.body ? `<div class="ew-cbody">${q.body}</div>` : ''}<div class="ew-choices">${buttons}</div></section>`;
    host.appendChild(this.el);
    const box = this.el.querySelector<HTMLElement>('.ew-choice');
    if (!box) throw new Error('missing .ew-choice');
    this.box = box;
    this.el.addEventListener('click', this.onClick);
    this.body()?.addEventListener('scroll', this.marks, { passive: true });
    this.move(this.index, false);
  }

  /** The hints for the plate while the window is open. */
  hints(): string {
    return hintsHtml([this.q.body ? 'scroll' : 'move', 'ok', 'back']);
  }

  key(key: string): boolean {
    const n = this.q.choices.length;
    const scroll = this.q.body ? SCROLL_KEYS[key] : undefined;
    if (scroll) this.scrollBody(scroll);
    else if (key === 'ArrowRight' || key === 'ArrowDown') this.move((this.index + 1) % n);
    else if (key === 'ArrowLeft' || key === 'ArrowUp') this.move((this.index + n - 1) % n);
    else if (key === 'Enter' || key === ' ') this.pick(this.q.choices[this.index]?.id ?? null);
    else if (key === 'Escape' || key === 'Backspace') this.pick(null);
    return true;
  }

  /** Centres the window on a `fit.w` x `fit.h` screen, its size in whole 8-pixel tiles. */
  layout(fit: { w: number; h: number; unit: number }): void {
    const w = Math.min(this.q.width ?? WIDTH, Math.floor((fit.w - 16) / 8) * 8);
    const s = this.box.style;
    s.width = `calc(var(--k) * ${w})`;
    s.height = '';
    const h = Math.min(fit.h - 16, Math.ceil(this.box.offsetHeight / fit.unit / 8) * 8);
    s.height = `calc(var(--k) * ${h})`;
    s.left = `calc(var(--k) * ${Math.floor((fit.w - w) / 2)})`;
    s.top = `calc(var(--k) * ${Math.floor((fit.h - h) / 2)})`;
    this.marks();
  }

  /** True for the window's own parts (it handles their clicks). */
  owns(el: HTMLElement): boolean {
    return this.el.contains(el);
  }

  destroy(): void {
    this.el.remove();
  }

  private body(): HTMLElement | null {
    return this.el.querySelector<HTMLElement>('.ew-cbody');
  }

  private marks = () => {
    const body = this.body();
    if (body) markScroll(body);
  };

  /** A few lines per press of ↑ ↓, most of a page per L / R. */
  private scrollBody([pages, dir]: [boolean, 1 | -1]): void {
    const body = this.body();
    if (!body) return;
    body.scrollTop += dir * (pages ? body.clientHeight * 0.8 : body.clientHeight / 4);
    this.marks();
  }

  private move(i: number, sound = true): void {
    if (sound && i !== this.index) this.hooks.sound('ui:menuCursor');
    this.index = i;
    const buttons = this.el.querySelectorAll<HTMLElement>('[data-choice]');
    buttons.forEach((b, k) => b.classList.toggle('on', k === i));
    buttons[i]?.focus({ preventScroll: true });
  }

  private pick(id: string | null): void {
    this.hooks.sound(id === null ? 'ui:close' : 'ui:confirm');
    this.hooks.pick(id);
  }

  private onClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement;
    const b = target.closest<HTMLElement>('[data-choice]');
    if (b) this.pick(this.q.choices[Number(b.dataset.choice)]?.id ?? null);
    else if (!this.box.contains(target)) this.pick(null);
  };
}
