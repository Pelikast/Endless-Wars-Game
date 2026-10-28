import { LANGUAGES, t, type Lang } from '../i18n/index.js';
import { AI_SPEEDS, ART_CHOICES, FPS_CHOICES, MUSIC_CHOICES, MUSIC_SOURCES, type Settings } from '../settings.js';
import { applySettingsClick } from './settings-ui.js';
import { esc, focusNav } from './dom.js';
import { consoleStyle } from './console.js';
import { acceptAttr } from './import-screen.js';
import { pageHtml } from './page.js';

/** A line of Options: a setting and the values it takes, in the order ← → walks them. */
export interface OptionRow {
  key: 'music' | 'sfx' | 'musicSource' | 'art' | 'battle' | 'dialogue' | 'aiSpeed' | 'fps' | 'showFps' | 'lang';
  values: string[];
}

export const OPTION_ROWS: OptionRow[] = [
  { key: 'music', values: MUSIC_CHOICES.map(String) },
  { key: 'sfx', values: MUSIC_CHOICES.map(String) },
  { key: 'musicSource', values: [...MUSIC_SOURCES] },
  { key: 'art', values: [...ART_CHOICES] },
  { key: 'battle', values: ['true', 'false'] },
  { key: 'dialogue', values: ['true', 'false'] },
  { key: 'aiSpeed', values: Object.keys(AI_SPEEDS) },
  { key: 'fps', values: FPS_CHOICES.map(String) },
  { key: 'showFps', values: ['true', 'false'] },
  { key: 'lang', values: Object.keys(LANGUAGES) },
];

/** The value a row shows now. */
export const optionValue = (s: Settings, row: OptionRow): string => String(s[row.key]);

/** The settings with one row moved to its next (`dir` 1) or previous (-1) value, wrapping. */
export function stepOption(s: Settings, row: OptionRow, dir: 1 | -1): Settings {
  const i = row.values.indexOf(optionValue(s, row));
  const v = row.values[(i + dir + row.values.length) % row.values.length];
  return (v !== undefined && applySettingsClick(s, { dataset: { set: row.key, value: v } })) || s;
}

function valueLabel(row: OptionRow, v: string): string {
  switch (row.key) {
    case 'music':
    case 'sfx':
      return v === '0' ? t('settings.musicOff') : `${v} %`;
    case 'musicSource':
    case 'art':
      return t(`settings.arts.${v}`);
    case 'battle':
    case 'dialogue':
    case 'showFps':
      return t(v === 'true' ? 'settings.battleOn' : 'settings.battleOff');
    case 'aiSpeed':
      return t(`settings.${v}`);
    case 'fps':
      return v === '0' ? t('settings.unlimited') : v;
    case 'lang':
      return LANGUAGES[v as Lang].name;
  }
}

/**
 * Options, opened from the main menu: one line per setting, its value between
 * two arrows; ← → (or a click on an arrow, or A / Enter) changes it at once.
 * The ROMs section (main ROM, read again, remove, add) comes after.
 */
export class OptionsScreen {
  private el: HTMLElement;

  constructor(
    private root: HTMLElement,
    private hooks: {
      settings(): Settings;
      change(s: Settings): void;
      romsHtml(): string;
      romCommand(el: HTMLElement): void;
      addRoms(files: File[]): void;
      back(): void;
      sound(use: string): void;
    },
  ) {
    root.innerHTML = '';
    this.el = document.createElement('div');
    this.el.className = 'ew ew-page ew-options';
    this.el.setAttribute('style', consoleStyle());
    root.appendChild(this.el);
    this.el.addEventListener('click', this.onClick);
    this.el.addEventListener('change', this.onChange);
    this.render();
    this.el.querySelector<HTMLElement>('.ew-opt')?.focus();
  }

  render(): void {
    const s = this.hooks.settings();
    const rows = OPTION_ROWS.map((row) => {
      const v = optionValue(s, row);
      const label = t(`settings.${row.key === 'lang' ? 'language' : row.key}`);
      return `<div class="ew-opt" tabindex="0" role="group" data-focus data-key="${row.key}" aria-label="${esc(`${label} : ${valueLabel(row, v)}`)}">
        <span class="ew-opt-name">${esc(label)}</span>
        <span class="ew-opt-val"><button class="ew-step" data-step="-1" tabindex="-1" aria-label="${esc(t('mainMenu.previous'))}"><i class="ew-arr l"></i></button>
        <output aria-live="polite">${esc(valueLabel(row, v))}</output>
        <button class="ew-step" data-step="1" tabindex="-1" aria-label="${esc(t('mainMenu.next'))}"><i class="ew-arr"></i></button></span></div>`;
    }).join('');
    const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-key], [data-cmd][data-id]');
    const again = focused && this.el.contains(focused) ? (focused.dataset.key ? `[data-key="${focused.dataset.key}"]` : `[data-cmd="${focused.dataset.cmd}"][data-id="${focused.dataset.id}"]`) : null;
    this.el.innerHTML = pageHtml(
      t('mainMenu.entries.options'),
      `<div class="ew-opts">${rows}</div><div class="ew-roms">${this.hooks.romsHtml()}<input type="file" class="romfile"${acceptAttr('.gba,.nds,.zip')} multiple hidden></div>
      <p class="ew-dim">${esc(t('settings.musicHint'))}</p>`,
      ['move', 'change', 'back'],
    );
    if (again) this.el.querySelector<HTMLElement>(again)?.focus();
  }

  key(key: string): boolean {
    const row = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('.ew-opt');
    if (row && (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'Enter' || key === ' ')) {
      this.step(row.dataset.key ?? '', key === 'ArrowLeft' ? -1 : 1);
      return true;
    }
    if (key === 'ArrowUp' || key === 'ArrowDown') this.hooks.sound('ui:menuCursor');
    return focusNav(this.el, key, () => this.back()) || true;
  }

  destroy(): void {
    this.el.remove();
  }

  private back(): void {
    this.hooks.sound('ui:close');
    this.hooks.back();
  }

  private step(key: string, dir: 1 | -1): void {
    const row = OPTION_ROWS.find((r) => r.key === key);
    if (!row) return;
    this.hooks.sound('ui:menuCursor');
    this.hooks.change(stepOption(this.hooks.settings(), row, dir));
    this.render();
    this.el.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus();
  }

  private onClick = (e: MouseEvent) => {
    const el = e.target as HTMLElement;
    const step = el.closest<HTMLElement>('.ew-step');
    if (step) {
      this.step(step.closest<HTMLElement>('.ew-opt')?.dataset.key ?? '', Number(step.dataset.step) as 1 | -1);
      return;
    }
    const cmd = el.closest<HTMLElement>('[data-cmd]');
    if (!cmd) return;
    if (cmd.dataset.cmd === 'back') return this.back();
    if (cmd.dataset.cmd === 'romAdd') {
      this.el.querySelector<HTMLInputElement>('.romfile')?.click();
      return;
    }
    if (cmd.dataset.cmd?.startsWith('rom')) this.hooks.romCommand(cmd);
  };

  private onChange = (e: Event) => {
    const input = e.target as HTMLInputElement;
    if (!input.classList.contains('romfile') || !input.files?.length) return;
    this.hooks.addRoms([...input.files]);
    input.value = '';
  };
}

/**
 * The settings window during a game, in the console style: the same lines as
 * Options, each arrow a `set` button with the value it leads to (handled by
 * `applySettingsClick` like the old chips), then the close button.
 */
export function optionsSheetHtml(s: Settings): string {
  const rows = OPTION_ROWS.map((row) => {
    const v = optionValue(s, row);
    const label = t(`settings.${row.key === 'lang' ? 'language' : row.key}`);
    const i = row.values.indexOf(v);
    const to = (dir: number) => row.values[(i + dir + row.values.length) % row.values.length] ?? v;
    const arrow = (dir: number) =>
      `<button class="ew-step" data-cmd="set" data-set="${row.key}" data-value="${esc(to(dir))}" aria-label="${esc(`${label} : ${valueLabel(row, to(dir))}`)}"><i class="ew-arr${dir < 0 ? ' l' : ''}"></i></button>`;
    return `<div class="ew-opt" role="group" aria-label="${esc(label)}"><span class="ew-opt-name">${esc(label)}</span>
      <span class="ew-opt-val">${arrow(-1)}<output>${esc(valueLabel(row, v))}</output>${arrow(1)}</span></div>`;
  }).join('');
  return `<div class="ew ew-page ew-sheet" style="${consoleStyle()}"><div class="ew-page-body"><h1>${esc(t('settings.title'))}</h1><div class="ew-opts">${rows}</div><p class="ew-dim">${esc(t('settings.musicHint'))}</p>
    <button class="primary" data-cmd="closeModal">${esc(t('settings.close'))}</button></div></div>`;
}
