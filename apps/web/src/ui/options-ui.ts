import type { RomLanguage } from '@awm/rom';
import { LANGUAGES, t, type Lang } from '../i18n/index.js';
import { ROM_LANGUAGE_SETTINGS } from '../rom/language.js';
import { AI_SPEEDS, ART_CHOICES, BOARD_DISPLAYS, FPS_CHOICES, MUSIC_CHOICES, MUSIC_SOURCES, type Settings } from '../settings.js';
import { applySettingsClick } from './settings-ui.js';
import { esc } from './dom.js';

/**
 * The two lists of settings: the ones a player looks for first (sound, language, the game's
 * pace and scenes), then the technical ones: the two tabs of Options.
 */
export type OptionGroup = 'main' | 'advanced';

/** The pages of settings of the window opened during a game (`ui/game/options-sheet.ts`). */
export type InGameTab = 'sound' | 'game' | 'display';

/** A line of Options: a setting and the values it takes, in the order ← → walks them. */
export interface OptionRow {
  key: 'music' | 'sfx' | 'musicSource' | 'art' | 'board' | 'camInvertX' | 'camInvertY' | 'battle' | 'capture' | 'dialogue' | 'aiSpeed' | 'fps' | 'showFps' | 'lang' | 'romLang';
  values: string[];
  group: OptionGroup;
  /** Its page during a game; null: not offered there (the sheet has no ROM list). */
  tab: InGameTab | null;
}

export const OPTION_ROWS: OptionRow[] = [
  { key: 'music', values: MUSIC_CHOICES.map(String), group: 'main', tab: 'sound' },
  { key: 'sfx', values: MUSIC_CHOICES.map(String), group: 'main', tab: 'sound' },
  { key: 'lang', values: Object.keys(LANGUAGES), group: 'main', tab: 'game' },
  // The values are narrowed to the imported ROMs' languages by `optionRows`.
  { key: 'romLang', values: [...ROM_LANGUAGE_SETTINGS], group: 'main', tab: null },
  { key: 'aiSpeed', values: Object.keys(AI_SPEEDS), group: 'main', tab: 'game' },
  { key: 'battle', values: ['true', 'false'], group: 'main', tab: 'game' },
  { key: 'capture', values: ['true', 'false'], group: 'main', tab: 'game' },
  { key: 'dialogue', values: ['true', 'false'], group: 'main', tab: 'game' },
  { key: 'board', values: [...BOARD_DISPLAYS], group: 'advanced', tab: 'display' },
  { key: 'art', values: [...ART_CHOICES], group: 'advanced', tab: 'display' },
  { key: 'musicSource', values: [...MUSIC_SOURCES], group: 'advanced', tab: 'sound' },
  { key: 'camInvertX', values: ['true', 'false'], group: 'advanced', tab: 'display' },
  { key: 'camInvertY', values: ['true', 'false'], group: 'advanced', tab: 'display' },
  { key: 'fps', values: FPS_CHOICES.map(String), group: 'advanced', tab: 'display' },
  { key: 'showFps', values: ['true', 'false'], group: 'advanced', tab: 'display' },
];

/**
 * The settings of a group, in order. The language of the games' texts is there only when some
 * imported ROM holds several (`romLanguages`, from `romLanguageChoices`), offering Automatic and
 * those languages.
 */
export function optionRows(group: OptionGroup, romLanguages: readonly RomLanguage[] = []): OptionRow[] {
  return OPTION_ROWS.filter((r) => r.group === group && (r.key !== 'romLang' || romLanguages.length > 0)).map((r) =>
    r.key === 'romLang' ? { ...r, values: ['auto', ...romLanguages] } : r,
  );
}

/** The name of a tab of Options. */
export const groupLabel = (group: OptionGroup) => t(`settings.tabs.${group}`);

/**
 * A setting's line, the same in Options and in the window during a game: its name, then its
 * value between the two arrows `arrow` draws (a key of the screen, or a button of the window).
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
    case 'capture':
      return t('settings.captureHint');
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
    case 'capture':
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
