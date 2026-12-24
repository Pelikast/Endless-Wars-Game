/**
 * The settings window during a game: one short page per tab, so that nothing scrolls on a phone.
 * Its markup, its keys and where the focus stays when it is drawn again.
 */
import { t } from '../../i18n/index.js';
import type { Settings } from '../../settings.js';
import { consoleStyle } from '../console.js';
import { esc, setHtml } from '../dom.js';
import { OPTION_ROWS, optionLabel, optionLineHtml, optionValue, valueLabel, type InGameTab, type OptionRow } from '../options-ui.js';
import { tabsHtml } from '../widgets/parts.js';

export const SHEET_TABS: readonly SheetTab[] = ['sound', 'game', 'display', 'report'];
export type SheetTab = InGameTab | 'report';

const tabLabel = (tab: SheetTab) => t(`settings.tabs.${tab}`);

/** A setting's line: one stop for the keys; its arrows are for the pointer (and ← →, which press them). */
function lineHtml(s: Settings, row: OptionRow): string {
  const label = optionLabel(row);
  const i = row.values.indexOf(optionValue(s, row));
  const to = (dir: number) => row.values[(i + dir + row.values.length) % row.values.length] ?? '';
  const arrow = (dir: 1 | -1) =>
    `<button class="ew-step" tabindex="-1" data-cmd="set" data-set="${row.key}" data-value="${esc(to(dir))}" aria-label="${esc(`${label} : ${valueLabel(row, to(dir))}`)}"><i class="ew-arr${dir < 0 ? ' l' : ''}"></i></button>`;
  return `<div class="ew-setting" role="group" tabindex="0" aria-label="${esc(label)}">${optionLineHtml(s, row, arrow)}</div>`;
}

/**
 * The window on the tab `current`; `report` is the last page (HTML: Report a problem). Every page is
 * there, stacked, the others unseen: the window has the size of the tallest and does not jump.
 */
export function optionsSheetHtml(s: Settings, current: SheetTab, report: string): string {
  const lines = (tab: SheetTab) => `<div class="ew-opts">${OPTION_ROWS.filter((r) => r.tab === tab).map((r) => lineHtml(s, r)).join('')}</div>`;
  const panels = SHEET_TABS.map(
    (tab) => `<div class="gm-optpanel${tab === current ? ' on' : ''}" role="tabpanel" aria-label="${esc(tabLabel(tab))}">${tab === 'report' ? report : lines(tab)}</div>`,
  ).join('');
  const tabs = tabsHtml(SHEET_TABS.map((id) => ({ id, label: tabLabel(id) })), current);
  return `<div class="gm-screen" data-cmd="closeModal"><div class="gm-optsheet"><div class="ew ew-page ew-sheet" style="${consoleStyle()}"><div class="ew-page-body">
    <div class="gm-opthead"><h1>${esc(t('settings.title'))}</h1>${tabs}</div><div class="gm-optpanels">${panels}</div>
    <button class="primary gm-optclose" data-cmd="closeModal">${esc(t('settings.close'))}</button></div></div></div></div>`;
}

export type SheetAction = { do: 'tab' | 'step'; dir: 1 | -1 } | { do: 'focus'; at: number } | { do: 'press' | 'close' } | null;

/**
 * What a key does with the focus on stop `at` of `count` (-1: on none), `onLine`: that stop is a
 * setting. L / R arrive as PageUp / PageDown (gamepad and keyboard alike).
 */
export function sheetKey(key: string, at: number, count: number, onLine: boolean): SheetAction {
  switch (key) {
    case 'PageUp':
      return { do: 'tab', dir: -1 };
    case 'PageDown':
      return { do: 'tab', dir: 1 };
    case 'ArrowUp':
      return { do: 'focus', at: at < 0 ? count - 1 : (at - 1 + count) % count };
    case 'ArrowDown':
      return { do: 'focus', at: (at + 1) % count };
    case 'ArrowLeft':
      return { do: onLine ? 'step' : 'tab', dir: -1 };
    case 'ArrowRight':
      return { do: onLine ? 'step' : 'tab', dir: 1 };
    case 'Enter':
    case ' ':
      if (at < 0) return { do: 'focus', at: 0 };
      return onLine ? { do: 'step', dir: 1 } : { do: 'press' };
    case 'Escape':
    case 'Backspace':
      return { do: 'close' };
    default:
      return null;
  }
}

/** The places the keys stop at on the page shown: its settings or buttons, then Close. */
const stopsOf = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('.gm-optpanel.on .ew-setting, .gm-optpanel.on .ew-reportbar button, .gm-optclose')];

const focusedStop = (stops: HTMLElement[]) => stops.findIndex((el) => el.contains(document.activeElement));

/** The tab on view and the keys of the window; its HTML comes from `optionsSheetHtml`. */
export class OptionsSheet {
  tab: SheetTab = 'sound';
  /** The tab last drawn: on the same one the focus keeps its line, on another it starts again. */
  private drawn: SheetTab | null = null;

  open(): void {
    this.tab = 'sound';
    this.drawn = null;
  }

  select(id: string): void {
    this.tab = SHEET_TABS.find((tab) => tab === id) ?? this.tab;
  }

  private turn(dir: 1 | -1): void {
    const n = SHEET_TABS.length;
    this.tab = SHEET_TABS[(SHEET_TABS.indexOf(this.tab) + dir + n) % n] ?? this.tab;
  }

  draw(root: HTMLElement, html: string): void {
    const before = stopsOf(root);
    const at = focusedStop(before);
    // Close stays chosen from tab to tab, so that ← → keep turning them.
    const onClose = at >= 0 && at === before.length - 1;
    if (!setHtml(root, html)) return;
    const stops = stopsOf(root);
    const kept = this.drawn === this.tab ? Math.max(0, at) : 0;
    (stops[onClose ? stops.length - 1 : kept] ?? stops[0])?.focus({ preventScroll: true });
    this.drawn = this.tab;
  }

  key(root: HTMLElement, key: string, hooks: { redraw(): void; close(): void }): void {
    const stops = stopsOf(root);
    const at = focusedStop(stops);
    const el = stops[at];
    const action = sheetKey(key, at, stops.length, !!el?.classList.contains('ew-setting'));
    switch (action?.do) {
      case 'tab':
        this.turn(action.dir);
        hooks.redraw();
        break;
      case 'focus':
        stops[action.at]?.focus();
        break;
      case 'step':
        // A line's two arrows: back, then forward.
        el?.querySelectorAll<HTMLElement>('[data-cmd="set"]')[action.dir < 0 ? 0 : 1]?.click();
        break;
      case 'press':
        el?.click();
        break;
      case 'close':
        hooks.close();
        break;
    }
  }
}
