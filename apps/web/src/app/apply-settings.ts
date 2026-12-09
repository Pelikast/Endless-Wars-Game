/** Settings changed (Options page or the game's settings window): kept, then applied at once. */
import { setLanguage } from '../i18n/index.js';
import { saveSettings, type Settings } from '../settings.js';
import { app, music } from './context.js';
import { wishChanged } from '../rom/language.js';
import { pickTheme, updateStaleRoms } from './roms.js';

/** Sound and language the settings ask for, before anything is shown. */
export function applyStartSettings(): void {
  music.setVolume(app.settings.music / 100);
  music.setEffectsVolume(app.settings.sfx / 100);
  music.setSource(app.settings.musicSource);
  setLanguage(app.settings.lang);
}

export function applySettings(next: Settings): void {
  const { art } = app.settings;
  const rereadTexts = wishChanged(app.settings, next);
  app.settings = next;
  saveSettings(next);
  setLanguage(next.lang);
  if (app.pixi) app.pixi.ticker.maxFPS = next.fps;
  music.setVolume(next.music / 100);
  music.setEffectsVolume(next.sfx / 100);
  music.setSource(next.musicSource);
  if (!next.showFps) app.screens.game?.ui.setFps(null);
  // Takes effect on the next board drawn (game or editor); a game on screen follows the board's display at once.
  // Only a new graphics choice makes a new theme: the menus' map is drawn once per theme.
  const themed = next.art !== art ? pickTheme() : Promise.resolve();
  void themed.then(() => app.screens.game?.display.follow());
  // The texts of the games follow the language: a ROM read in another one is read again (a game on screen keeps its own).
  if (rereadTexts) void updateStaleRoms(() => {});
}
