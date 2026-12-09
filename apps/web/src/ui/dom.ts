/** Escapes text for innerHTML. */
export function esc(s: string | number): string {
  return String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

/** The HTML each element was last given by `setHtml`. */
const shownHtml = new WeakMap<HTMLElement, string>();

/** Sets innerHTML only when it changed (keeps focus and avoids layout work), or always with `force`. */
export function setHtml(el: HTMLElement, html: string, force = false): boolean {
  if (!force && shownHtml.get(el) === html) return false;
  shownHtml.set(el, html);
  el.innerHTML = html;
  return true;
}

/**
 * Keyboard / gamepad navigation inside a screen made of buttons: arrows move
 * the focus, Enter (A) presses, Escape (B) runs `back`. Returns true when the key was used.
 */
export function focusNav(root: HTMLElement, key: string, back?: () => void): boolean {
  const items = [...root.querySelectorAll<HTMLElement>('button:not([disabled]), select, [data-focus]')].filter(
    (el) => el.offsetParent !== null,
  );
  const i = items.indexOf(document.activeElement as HTMLElement);
  if (key === 'ArrowDown' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowLeft') {
    const step = key === 'ArrowDown' || key === 'ArrowRight' ? 1 : -1;
    const el = document.activeElement as HTMLElement;
    // Left / right change the value of a focused select.
    if (el instanceof HTMLSelectElement && (key === 'ArrowLeft' || key === 'ArrowRight')) {
      el.selectedIndex = Math.max(0, Math.min(el.options.length - 1, el.selectedIndex + step));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    items[(i + step + items.length) % items.length]?.focus();
    return true;
  }
  if (key === 'Enter' || key === ' ') {
    const el = items[i] ?? items[0];
    if (el && i < 0) el.focus();
    else el?.click();
    return true;
  }
  if (key === 'Escape' && back) {
    back();
    return true;
  }
  return false;
}

/** Hands the player a JSON file to save (map files, save files). */
export function downloadJson(name: string, text: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  // The click starts the download at once; the address is let go a little later (Safari reads it after the click).
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** A line shown briefly in `el` (its `show` class) for `ms`; a new line restarts the delay. */
export class Toast {
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly el: HTMLElement,
    private readonly ms: number,
  ) {}

  show(text: string): void {
    this.el.textContent = text;
    this.el.classList.add('show');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.el.classList.remove('show'), this.ms);
  }

  /** Stops the pending hide (the screen closes). */
  stop(): void {
    clearTimeout(this.timer);
  }
}
