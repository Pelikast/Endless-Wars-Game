/**
 * The player's ROMs on this device and what is drawn and played from them:
 * the board theme, the battle screen, the music, Options > ROMs.
 */
import type { GameId } from '@awm/engine';
import { RomError } from '@awm/rom';
import { t } from '../i18n/index.js';
import { romTheme } from '../render/rom-theme.js';
import { placeholderTheme } from '../render/theme.js';
import { forgetRom, listRoms } from '../rom/files.js';
import { importRom, reextract, reextractStale } from '../rom/import.js';
import { clearGame, extractedGames, loadArt, loadBattle } from '../rom/store.js';
import { saveSettings } from '../settings.js';
import { bootScreen, devBypass, legacyGames, mainRomGame, type BootState } from '../ui/boot.js';
import type { RomsView } from '../ui/roms-ui.js';
import { app, dom, music } from './context.js';

/** Picks the board graphics from the kits read on this device (the `art` setting). */
export async function pickTheme(): Promise<void> {
  app.artKits = await loadArt();
  const kits = app.settings.art === 'builtin' ? [] : app.artKits;
  // Automatic: AW2 first (the owner's choice), then Dual Strike, then AW1.
  const pick = (g: string) => kits.find((k) => k.game === g);
  const kit = app.settings.art === 'auto' ? (pick('aw2') ?? pick('awds') ?? kits[0]) : pick(app.settings.art);
  // What the chosen kit lacks (Dual Strike's units on GBA graphics) comes from the other ROMs, in the same order.
  const others = ['aw2', 'awds', 'aw1'].flatMap((g) => kits.filter((k) => k.game === g && k !== kit));
  const fallback = others.reduceRight((rest, k) => romTheme(k, rest), placeholderTheme);
  app.theme = kit ? romTheme(kit, fallback) : placeholderTheme;
}

export async function pickBattle(): Promise<void> {
  app.battleKit = await loadBattle();
}

export async function refreshRoms(): Promise<void> {
  [app.roms.records, app.roms.extracted] = await Promise.all([listRoms(), extractedGames()]);
}

/** What decides the first screen (without any game on this device, only the import screen exists). */
export const romBoot = (): BootState => ({
  roms: app.roms.records.map((r) => r.game),
  extracted: app.roms.extracted,
  bypass: devBypass(location.search),
});

/** The ROM that dresses the title and the menus. */
export const mainRom = () => mainRomGame(app.roms.records, app.roms.extracted, app.settings.mainRom);

export function romsView(): RomsView {
  return { records: app.roms.records, legacy: legacyGames(romBoot()), missing: app.roms.missing, main: mainRom(), status: app.roms.status };
}

/** Graphics, music and battle kits, and the missions on the setup page, read again. */
export function kitsChanged(): Promise<void> {
  app.menuSource = null;
  app.kitsReady = (async () => {
    await refreshRoms();
    await Promise.all([pickTheme(), music.load(), pickBattle()]);
    void app.screens.campaign?.reloadMissions();
  })().catch((e: unknown) => console.error('kits not read again', e));
  return app.kitsReady;
}

function renderRomScreens(): void {
  app.screens.campaign?.render();
  app.screens.maps?.render();
  app.screens.options?.render();
}

/** Options > ROMs commands (removing is asked first by the screen); `noGameLeft` opens the import screen when the last ROM was removed. */
export async function romCommand(cmd: string, game: GameId, noGameLeft: () => void): Promise<void> {
  const name = t(`gamesShort.${game}`);
  try {
    if (cmd === 'romMain') {
      app.settings = { ...app.settings, mainRom: game };
      saveSettings(app.settings);
    } else if (cmd === 'romRemove') {
      await forgetRom(game);
      await clearGame(game);
      app.roms.missing = app.roms.missing.filter((g) => g !== game);
      app.roms.status = '';
      await kitsChanged();
      if (bootScreen(romBoot()) === 'import') return noGameLeft();
    } else if (cmd === 'romRe') {
      const rec = app.roms.records.find((r) => r.game === game);
      if (!rec) return;
      app.roms.status = t('import.updating', { game: name });
      renderRomScreens();
      const ok = await reextract(rec, app.settings, () => {}, true);
      app.roms.missing = ok ? app.roms.missing.filter((g) => g !== game) : [...new Set([...app.roms.missing, game])];
      app.roms.status = ok ? t('roms.done', { game: name }) : t('roms.missing');
      await kitsChanged();
    }
  } catch (e) {
    // The device's storage failed (blocked or full): said on the line under the ROMs.
    console.error('ROM command failed', e);
    app.roms.status = e instanceof RomError ? t(`rom.errors.${e.code}`) : t('rom.errors.storage');
  }
  renderRomScreens();
}

/** Options > ROMs > Add: imports the files one after the other, the status line tells how it goes. */
export async function addRoms(files: File[]): Promise<void> {
  for (const file of files) {
    app.roms.status = t('rom.reading');
    app.screens.options?.render();
    try {
      const r = await importRom({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }, app.settings);
      app.roms.status = t('rom.loaded', { game: t(`games.${r.game}`), n: r.missions }) + (r.kept ? '' : ' — ' + t('import.notKept'));
    } catch (e) {
      app.roms.status = e instanceof RomError ? t(`rom.errors.${e.code}`) : t('rom.errors.unknown');
    }
    await kitsChanged();
    app.screens.options?.render();
  }
}

/** A short line at the top of the screen (updates done in the background); `ms`: hidden after that long. */
function notice(text: string, ms = 0): void {
  let el = document.getElementById('notice');
  if (!el) {
    el = document.createElement('div');
    el.id = 'notice';
    el.setAttribute('role', 'status');
    dom.app.appendChild(el);
  }
  const line = el;
  line.textContent = text;
  line.hidden = !text;
  if (ms) setTimeout(() => line.textContent === text && (line.hidden = true), ms);
}

/**
 * One pass over the kept ROMs: those read by an older version of the readers, or in another language
 * than the one the settings want, are read again; `updated` runs once new kits are in place.
 * `atBoot`: ROMs that cannot be read again at all (kits left by an older version) are announced too.
 */
async function updateOnce(updated: () => void, atBoot: boolean): Promise<void> {
  const result = await reextractStale(app.settings, (game) => notice(t('import.updating', { game: t(`gamesShort.${game}`) })));
  app.roms.missing = result.missing;
  if (result.updated.length) {
    await kitsChanged();
    updated();
    notice(t('import.updated'), 3000);
  } else notice('');
  const unreadable = [...(atBoot ? legacyGames(romBoot()) : []), ...result.missing];
  if (unreadable.length) notice(t('import.reimport', { games: unreadable.map((g) => t(`gamesShort.${g}`)).join(', ') }), 8000);
}

let updating: Promise<void> | null = null;
let again = false;

/**
 * Reads again, by itself, every kept ROM that is out of date: extracted by an older version of the
 * readers (at boot), or in another language than the settings want (after a change of the
 * language). One pass at a time: a call during a pass makes it start over with the latest settings.
 */
export function updateStaleRoms(updated: () => void, atBoot = false): Promise<void> {
  if (updating) {
    again = true;
    return updating;
  }
  updating = (async () => {
    do {
      again = false;
      await updateOnce(updated, atBoot);
    } while (again);
  })().finally(() => void (updating = null));
  return updating;
}
