/**
 * Parts shared by the console screens (`ConsoleScreen`): windows in nine
 * slices (`.ew-box` in the style sheet), tabs, value pickers, all placed in
 * logical pixels (`--k`).
 */
import { t } from '../../i18n/index.js';
import { esc } from '../dom.js';

/** A rectangle in logical pixels. */
export type Box = { x: number; y: number; w: number; h: number };

/** Sets CSS lengths in logical pixels on an element (null clears one). */
export function place(el: HTMLElement | null, css: Record<string, number | null>): void {
  if (!el) return;
  for (const [k, v] of Object.entries(css)) el.style.setProperty(k, v === null ? '' : `calc(var(--k) * ${v})`);
}

export const boxCss = (b: Box) => ({ left: b.x, top: b.y, width: b.w, height: b.h });

/** Tabs, changed by a tap or by the screen's keys (← → or L / R). */
export function tabsHtml(tabs: { id: string; label: string }[], current: string): string {
  const items = tabs
    .map((tab) => {
      const on = tab.id === current;
      return `<button class="ew-tab${on ? ' on' : ''}" role="tab" aria-selected="${on}" data-cmd="tab" data-id="${esc(tab.id)}">${esc(tab.label)}</button>`;
    })
    .join('');
  return `<div class="ew-tabrow" role="tablist">${items}</div>`;
}

/** A value picker on one line: its label, then the value between two arrows (`data-step` -1 / 1). */
export function pickerHtml(id: string, label: string, value: string, on: boolean, cls = ''): string {
  const arrow = (step: number) =>
    `<button class="ew-step" data-cmd="step" data-id="${esc(id)}" data-step="${step}" tabindex="-1" aria-label="${esc(t(step < 0 ? 'mainMenu.previous' : 'mainMenu.next'))}"><i class="ew-arr${step < 0 ? ' l' : ''}"></i></button>`;
  return `<div class="ew-pick${on ? ' on' : ''} ${cls}" data-row="${esc(id)}"><span class="ew-picklabel">${esc(label)}</span><span class="ew-pickval">${arrow(-1)}<output>${esc(value)}</output>${arrow(1)}</span></div>`;
}

/** A control with its line of help under it, kept in view together (`.ew-noted`). */
export const notedHtml = (control: string, note: string): string => `<div class="ew-noted">${control}<p class="ew-ptext ew-dim" role="note">${esc(note)}</p></div>`;
