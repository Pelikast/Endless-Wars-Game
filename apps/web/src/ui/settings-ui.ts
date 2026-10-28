import { LANGUAGES, t, type Lang } from '../i18n/index.js';
import { AI_SPEEDS, ART_CHOICES, FPS_CHOICES, MUSIC_CHOICES, MUSIC_SOURCES, type AiSpeed, type ArtChoice, type MusicSource, type Settings } from '../settings.js';
import { esc } from './dom.js';

/** The settings sheet; buttons carry data-set / data-value, handled by applySettingsClick. */
export function settingsHtml(s: Settings, roms = ''): string {
  const fps = FPS_CHOICES.map(
    (f) => `<button class="chip${s.fps === f ? ' on' : ''}" data-cmd="set" data-set="fps" data-value="${f}">${f ? f : esc(t('settings.unlimited'))}</button>`,
  ).join('');
  const langs = (Object.keys(LANGUAGES) as Lang[])
    .map((l) => `<button class="chip${s.lang === l ? ' on' : ''}" data-cmd="set" data-set="lang" data-value="${l}">${esc(LANGUAGES[l].name)}</button>`)
    .join('');
  return `<h2>${esc(t('settings.title'))}</h2>${roms}
    <h3>${esc(t('settings.fps'))}</h3><div class="chips">${fps}</div>
    <div class="chips"><button class="chip${s.showFps ? ' on' : ''}" data-cmd="set" data-set="showFps" data-value="${!s.showFps}">${esc(t('settings.showFps'))}</button></div>
    <h3>${esc(t('settings.aiSpeed'))}</h3><div class="chips">${(Object.keys(AI_SPEEDS) as AiSpeed[])
      .map((k) => `<button class="chip${s.aiSpeed === k ? ' on' : ''}" data-cmd="set" data-set="aiSpeed" data-value="${k}">${esc(t(`settings.${k}`))}</button>`)
      .join('')}</div>
    <h3>${esc(t('settings.art'))}</h3><div class="chips">${ART_CHOICES.map(
      (k) => `<button class="chip${s.art === k ? ' on' : ''}" data-cmd="set" data-set="art" data-value="${k}">${esc(t(`settings.arts.${k}`))}</button>`,
    ).join('')}</div>
    <h3>${esc(t('settings.music'))}</h3><div class="chips">${MUSIC_CHOICES.map(
      (k) => `<button class="chip${s.music === k ? ' on' : ''}" data-cmd="set" data-set="music" data-value="${k}">${k ? `${k} %` : esc(t('settings.musicOff'))}</button>`,
    ).join('')}</div>
    <h3>${esc(t('settings.musicSource'))}</h3><div class="chips">${MUSIC_SOURCES.map(
      (k) => `<button class="chip${s.musicSource === k ? ' on' : ''}" data-cmd="set" data-set="musicSource" data-value="${k}">${esc(t(`settings.arts.${k}`))}</button>`,
    ).join('')}</div>
    <h3>${esc(t('settings.sfx'))}</h3><div class="chips">${MUSIC_CHOICES.map(
      (k) => `<button class="chip${s.sfx === k ? ' on' : ''}" data-cmd="set" data-set="sfx" data-value="${k}">${k ? `${k} %` : esc(t('settings.musicOff'))}</button>`,
    ).join('')}</div><p class="hint">${esc(t('settings.musicHint'))}</p>
    <h3>${esc(t('settings.battle'))}</h3><div class="chips">${[true, false]
      .map((k) => `<button class="chip${s.battle === k ? ' on' : ''}" data-cmd="set" data-set="battle" data-value="${k}">${esc(t(k ? 'settings.battleOn' : 'settings.battleOff'))}</button>`)
      .join('')}</div><p class="hint">${esc(t('settings.battleHint'))}</p>
    <h3>${esc(t('settings.dialogue'))}</h3><div class="chips">${[true, false]
      .map((k) => `<button class="chip${s.dialogue === k ? ' on' : ''}" data-cmd="set" data-set="dialogue" data-value="${k}">${esc(t(k ? 'settings.battleOn' : 'settings.battleOff'))}</button>`)
      .join('')}</div><p class="hint">${esc(t('settings.dialogueHint'))}</p>
    <h3>${esc(t('settings.language'))}</h3><div class="chips">${langs}</div>
    <button data-cmd="closeModal">${esc(t('settings.close'))}</button>`;
}

/** Applies a settings button; returns the new settings, or null if the element was not one. */
export function applySettingsClick(s: Settings, el: HTMLElement): Settings | null {
  const key = el.dataset.set;
  const v = el.dataset.value ?? '';
  if (key === 'fps') return { ...s, fps: Number(v) };
  if (key === 'showFps') return { ...s, showFps: v === 'true' };
  if (key === 'battle') return { ...s, battle: v === 'true' };
  if (key === 'dialogue') return { ...s, dialogue: v === 'true' };
  if (key === 'aiSpeed' && v in AI_SPEEDS) return { ...s, aiSpeed: v as AiSpeed };
  if (key === 'art' && ART_CHOICES.includes(v as ArtChoice)) return { ...s, art: v as ArtChoice };
  if (key === 'sfx' && MUSIC_CHOICES.includes(Number(v) as never)) return { ...s, sfx: Number(v) };
  if (key === 'music' && MUSIC_CHOICES.includes(Number(v) as never)) return { ...s, music: Number(v) };
  if (key === 'musicSource' && MUSIC_SOURCES.includes(v as MusicSource)) return { ...s, musicSource: v as MusicSource };
  if (key === 'lang' && v in LANGUAGES) return { ...s, lang: v as Lang };
  return null;
}
