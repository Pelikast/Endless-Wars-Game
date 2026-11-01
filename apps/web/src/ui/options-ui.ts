import { LANGUAGES, t, type Lang } from '../i18n/index.js';
import { AI_SPEEDS, ART_CHOICES, BOARD_ANGLES, BOARD_DISPLAYS, FPS_CHOICES, MUSIC_CHOICES, MUSIC_SOURCES, type Settings } from '../settings.js';
import { applySettingsClick } from './settings-ui.js';
import { esc } from './dom.js';
import { consoleStyle } from './console.js';

/** The tabs of Options the settings are sorted in. */
export type OptionGroup = 'sound' | 'display' | 'game';

/** A line of Options: a setting and the values it takes, in the order ← → walks them. */
export interface OptionRow {
  key: 'music' | 'sfx' | 'musicSource' | 'art' | 'board' | 'boardAngle' | 'camInvertX' | 'camInvertY' | 'battle' | 'dialogue' | 'aiSpeed' | 'fps' | 'showFps' | 'lang';
  values: string[];
  group: OptionGroup;
}

export const OPTION_ROWS: OptionRow[] = [
  { key: 'music', values: MUSIC_CHOICES.map(String), group: 'sound' },
  { key: 'sfx', values: MUSIC_CHOICES.map(String), group: 'sound' },
  { key: 'musicSource', values: [...MUSIC_SOURCES], group: 'sound' },
  { key: 'art', values: [...ART_CHOICES], group: 'display' },
  { key: 'board', values: [...BOARD_DISPLAYS], group: 'display' },
  { key: 'boardAngle', values: [...BOARD_ANGLES], group: 'display' },
  { key: 'camInvertX', values: ['true', 'false'], group: 'display' },
  { key: 'camInvertY', values: ['true', 'false'], group: 'display' },
  { key: 'battle', values: ['true', 'false'], group: 'display' },
  { key: 'dialogue', values: ['true', 'false'], group: 'game' },
  { key: 'aiSpeed', values: Object.keys(AI_SPEEDS), group: 'game' },
  { key: 'fps', values: FPS_CHOICES.map(String), group: 'display' },
  { key: 'showFps', values: ['true', 'false'], group: 'display' },
  { key: 'lang', values: Object.keys(LANGUAGES), group: 'game' },
];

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

/** The value a row shows now. */
export const optionValue = (s: Settings, row: OptionRow): string => String(s[row.key]);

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
    case 'boardAngle':
      return t(`settings.boardAngles.${v}`);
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
  }
}

/**
 * The settings window during a game, in the console style: the same lines as
 * Options, each arrow a `set` button with the value it leads to (handled by
 * `applySettingsClick` like the old chips), then the close button.
 */
export function optionsSheetHtml(s: Settings): string {
  const rows = OPTION_ROWS.map((row) => {
    const v = optionValue(s, row);
    const label = optionLabel(row);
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
