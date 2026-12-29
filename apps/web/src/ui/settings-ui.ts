import { LANGUAGES, type Lang } from '../i18n/index.js';
import { ROM_LANGUAGE_SETTINGS, type RomLanguageSetting } from '../rom/language.js';
import { AI_SPEEDS, ART_CHOICES, BOARD_DISPLAYS, MUSIC_CHOICES, MUSIC_SOURCES, type AiSpeed, type ArtChoice, type BoardDisplay, type MusicSource, type Settings } from '../settings.js';

/** Applies a settings button (`data-set`, `data-value`); returns the new settings, or null if the element was not one. */
export function applySettingsClick(s: Settings, el: Pick<HTMLElement, 'dataset'>): Settings | null {
  const key = el.dataset.set;
  const v = el.dataset.value ?? '';
  if (key === 'fps') return { ...s, fps: Number(v) };
  if (key === 'showFps') return { ...s, showFps: v === 'true' };
  if (key === 'battle') return { ...s, battle: v === 'true' };
  if (key === 'capture') return { ...s, capture: v === 'true' };
  if (key === 'dialogue') return { ...s, dialogue: v === 'true' };
  if (key === 'camInvertX') return { ...s, camInvertX: v === 'true' };
  if (key === 'camInvertY') return { ...s, camInvertY: v === 'true' };
  if (key === 'aiSpeed' && Object.prototype.hasOwnProperty.call(AI_SPEEDS, v)) return { ...s, aiSpeed: v as AiSpeed };
  if (key === 'art' && ART_CHOICES.includes(v as ArtChoice)) return { ...s, art: v as ArtChoice };
  if (key === 'board' && BOARD_DISPLAYS.includes(v as BoardDisplay)) return { ...s, board: v as BoardDisplay, boardChosen: true };
  if (key === 'sfx' && (MUSIC_CHOICES as readonly number[]).includes(Number(v))) return { ...s, sfx: Number(v) };
  if (key === 'music' && (MUSIC_CHOICES as readonly number[]).includes(Number(v))) return { ...s, music: Number(v) };
  if (key === 'musicSource' && MUSIC_SOURCES.includes(v as MusicSource)) return { ...s, musicSource: v as MusicSource };
  if (key === 'lang' && Object.prototype.hasOwnProperty.call(LANGUAGES, v)) return { ...s, lang: v as Lang };
  if (key === 'romLang' && ROM_LANGUAGE_SETTINGS.includes(v as RomLanguageSetting)) return { ...s, romLang: v as RomLanguageSetting };
  return null;
}
