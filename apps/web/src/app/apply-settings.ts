/** Settings changed (Options page or the game's settings window): kept, then applied at once. */
import { setLanguage } from '../i18n/index.js';
import { saveSettings, type Settings } from '../settings.js';
import { app, music } from './context.js';
import { applyGraphicsMode } from './graphics.js';
import { pickTheme } from './roms.js';

/** Sound and language the settings ask for, before anything is shown. */
export function applyStartSettings(): void {
  music.setVolume(app.settings.music / 100);
  music.setEffectsVolume(app.settings.sfx / 100);
  music.setSource(app.settings.musicSource);
  setLanguage(app.settings.lang);
  applyGraphicsMode();
}

export function applySettings(next: Settings): void {
  app.settings = next;
  saveSettings(next);
  setLanguage(next.lang);
  if (app.pixi) app.pixi.ticker.maxFPS = next.fps;
  music.setVolume(next.music / 100);
  music.setEffectsVolume(next.sfx / 100);
  music.setSource(next.musicSource);
  if (!next.showFps) app.screens.game?.ui.setFps(null);
  // Takes effect on the next board drawn (game or editor); a game on screen is drawn again in a new graphics mode.
  const restyle = applyGraphicsMode();
  void pickTheme().then(() => restyle && app.screens.game?.restyle());
}
