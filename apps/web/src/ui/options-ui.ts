import type { RomLanguage } from '@awm/rom';
import { LANGUAGES, t, type Lang } from '../i18n/index.js';
import { ROM_LANGUAGE_SETTINGS } from '../rom/language.js';
import { AI_SPEEDS, ART_CHOICES, BOARD_DISPLAYS, FPS_CHOICES, MUSIC_CHOICES, MUSIC_SOURCES, type Settings } from '../settings.js';
import { applySettingsClick } from './settings-ui.js';
import { esc } from './dom.js';
import { consoleStyle } from './console.js';

/**
 * The two lists of settings: the ones a player looks for first (sound, language, the game's
 * pace and scenes), then the technical ones. Options shows them as two tabs, the sheet opened
 * during a game one after the other: same lines, same order (but for the ROMs' language).
 */
export type OptionGroup = 'main' | 'advanced';

/** A line of Options: a setting and the values it takes, in the order ← → walks them. */
export interface OptionRow {
  key: 'music' | 'sfx' | 'musicSource' | 'art' | 'board' | 'camInvertX' | 'camInvertY' | 'battle' | 'dialogue' | 'aiSpeed' | 'fps' | 'showFps' | 'lang' | 'romLang';
  values: string[];
  group: OptionGroup;
}

export const OPTION_ROWS: OptionRow[] = [
  { key: 'music', values: MUSIC_CHOICES.map(String), group: 'main' },
  { key: 'sfx', values: MUSIC_CHOICES.map(String), group: 'main' },
  { key: 'lang', values: Object.keys(LANGUAGES), group: 'main' },
  // The values are narrowed to the imported ROMs' languages by `optionRows`.
  { key: 'romLang', values: [...ROM_LANGUAGE_SETTINGS], group: 'main' },
  { key: 'aiSpeed', values: Object.keys(AI_SPEEDS), group: 'main' },
  { key: 'battle', values: ['true', 'false'], group: 'main' },
  { key: 'dialogue', values: ['true', 'false'], group: 'main' },
  { key: 'board', values: [...BOARD_DISPLAYS], group: 'advanced' },
  { key: 'art', values: [...ART_CHOICES], group: 'advanced' },
  { key: 'musicSource', values: [...MUSIC_SOURCES], group: 'advanced' },
  { key: 'camInvertX', values: ['true', 'false'], group: 'advanced' },
  { key: 'camInvertY', values: ['true', 'false'], group: 'advanced' },
  { key: 'fps', values: FPS_CHOICES.map(String), group: 'advanced' },
  { key: 'showFps', values: ['true', 'false'], group: 'advanced' },
];

/**
 * The settings of a group, in order. The language of the games' texts is there only when some
 * imported ROM holds several (`romLanguages`, from `romLanguageChoices`), offering Automatic and
 * those languages; the game's settings sheet has no ROM list and leaves it out.
 */
export function optionRows(group: OptionGroup, romLanguages: readonly RomLanguage[] = []): OptionRow[] {
  return OPTION_ROWS.filter((r) => r.group === group && (r.key !== 'romLang' || romLanguages.length > 0)).map((r) =>
    r.key === 'romLang' ? { ...r, values: ['auto', ...romLanguages] } : r,
  );
}

/** The name of a group (the tabs of Options, the parts of the sheet in a game). */
export const groupLabel = (group: OptionGroup) => t(`settings.tabs.${group}`);

/**
 * A setting's line, the same in Options and in the sheet during a game: its name, then its
 * value between the two arrows `arrow` draws (a key of the screen, or a button of the sheet).
 */
export function optionLineHtml(s: Settings, row: OptionRow, arrow: (dir: 1 | -1) => string): string {
  return `<span class="ew-name">${esc(optionLabel(row))}</span><span class="ew-pickval">${arrow(-1)}<output>${esc(valueLabel(row, optionValue(s, row)))}</output>${arrow(1)}</span>`;
}

/** The name of a setting. */
export const optionLabel = (row: OptionRow) => t(`settings.${row.key === 'lang' ? 'language' : row.key}`);

/** What a setting does, for the preview of Options. */
export function optionAbout(row: OptionRow): string {
  switch (row.key) {
    case 'musicSource':
      return t('settings.musicHint');
    case 'battle':
      return t('settings.battleHint');
    case 'dialogue':
      return t('settings.dialogueHint');
    default:
      return t(`settings.about.${row.key}`);
  }
}

/** The value a row shows now (a language no imported ROM holds any more reads as Automatic). */
export function optionValue(s: Settings, row: OptionRow): string {
  const v = String(s[row.key]);
  return row.key === 'romLang' && !row.values.includes(v) ? 'auto' : v;
}

/** The settings with one row moved to its next (`dir` 1) or previous (-1) value, wrapping. */
export function stepOption(s: Settings, row: OptionRow, dir: 1 | -1): Settings {
  const i = row.values.indexOf(optionValue(s, row));
  const v = row.values[(i + dir + row.values.length) % row.values.length];
  return (v !== undefined && applySettingsClick(s, { dataset: { set: row.key, value: v } })) || s;
}

/** How a value of a setting reads. */
export function valueLabel(row: OptionRow, v: string): string {
  switch (row.key) {
    case 'music':
    case 'sfx':
      return v === '0' ? t('settings.musicOff') : `${v} %`;
    case 'musicSource':
    case 'art':
      return t(`settings.arts.${v}`);
    case 'board':
      return t(`settings.boards.${v}`);
    case 'battle':
    case 'dialogue':
    case 'showFps':
    case 'camInvertX':
    case 'camInvertY':
      return t(v === 'true' ? 'settings.battleOn' : 'settings.battleOff');
    case 'aiSpeed':
      return t(`settings.${v}`);
    case 'fps':
      return v === '0' ? t('settings.unlimited') : v;
    case 'lang':
      return LANGUAGES[v as Lang].name;
    case 'romLang':
      return v === 'auto' ? t('settings.arts.auto') : LANGUAGES[v as RomLanguage].name;
  }
}

/**
 * The settings window during a game, in the console style: the lines of Options, in the same
 * order, the advanced ones under their title; each arrow a `set` button with the value it leads
 * to (handled by `applySettingsClick`), then `more` (HTML: Report a problem) and the close button.
 */
export function optionsSheetHtml(s: Settings, more: string): string {
  const line = (row: OptionRow) => {
    const label = optionLabel(row);
    const i = row.values.indexOf(optionValue(s, row));
    const to = (dir: number) => row.values[(i + dir + row.values.length) % row.values.length] ?? '';
    const arrow = (dir: 1 | -1) =>
      `<button class="ew-step" data-cmd="set" data-set="${row.key}" data-value="${esc(to(dir))}" aria-label="${esc(`${label} : ${valueLabel(row, to(dir))}`)}"><i class="ew-arr${dir < 0 ? ' l' : ''}"></i></button>`;
    return `<div class="ew-setting" role="group" aria-label="${esc(label)}">${optionLineHtml(s, row, arrow)}</div>`;
  };
  const group = (g: OptionGroup) => `<h2>${esc(groupLabel(g))}</h2><div class="ew-opts">${optionRows(g).map(line).join('')}</div>`;
  return `<div class="ew ew-page ew-sheet" style="${consoleStyle()}"><div class="ew-page-body"><h1>${esc(t('settings.title'))}</h1>${group('main')}${group('advanced')}${more}
    <button class="primary" data-cmd="closeModal">${esc(t('settings.close'))}</button></div></div>`;
}
