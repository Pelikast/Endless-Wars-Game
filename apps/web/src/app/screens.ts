/**
 * The screens and the moves between them: import → title → menu → the pages,
 * the game, the editor and the online screens. Each `show…` closes the screen
 * on view, records the move in the browser history (`enter`) and opens its own.
 */
import type { AiLevel } from '@awm/ai';
import type { GameId, MapDef } from '@awm/engine';
import { rankedSetup, type PublishedMap } from '@awm/online';
import { titleMap } from '../brand/title-map.js';
import type { SceneSource } from '../brand/title-scene.js';
import { newMap } from '../editor/doc.js';
import { deleteMap, listMaps, newMapId } from '../editor/store.js';
import { Session, type GameSetup } from '../game/session.js';
import type { KeyTarget } from '../input/keyboard.js';
import { online, publishedId, rememberPublished, type RankedGame } from '../online/client.js';
import { loadMissions, loadUi } from '../rom/store.js';
import { loadGame, saveGame } from '../settings.js';
import { bootScreen, menuEntries, type Screen } from '../ui/boot.js';
import { CreditsScreen } from '../ui/credits.js';
import { HomeScreen, type SetupMode } from '../ui/home.js';
import { ImportScreen } from '../ui/import-screen.js';
import { MainMenu } from '../ui/main-menu.js';
import { OnlineScreen } from '../ui/online-ui.js';
import { OptionsScreen } from '../ui/options-ui.js';
import { romsHtml } from '../ui/roms-ui.js';
import { applySettingsClick } from '../ui/settings-ui.js';
import { TitleScreen } from '../ui/title-screen.js';
import { applySettings } from './apply-settings.js';
import { app, dom, music } from './context.js';
import { EditorScreen } from './editor-screen.js';
import { GameScreen } from './game-screen.js';
import { enter, followingHistory } from './history.js';
import { addRoms, kitsChanged, mainRom, romBoot, romCommand, romsView } from './roms.js';

/** The Pixi application, which `boot` creates before any screen with a board opens. */
function pixi() {
  if (!app.pixi) throw new Error('the board is not ready');
  return app.pixi;
}

/** Closes the screen on view; a screen still loading what it shows gives up (`app.nav`). */
function closeScreens(): void {
  app.nav++;
  const open = app.screens;
  for (const screen of Object.values(open)) screen?.destroy();
  for (const key of Object.keys(open) as (keyof typeof open)[]) open[key] = null;
}

/** Menus and pages are HTML; the game and the editor draw on the board. */
function showPages(): void {
  dom.stage.hidden = true;
  dom.home.hidden = false;
}

function showBoard(): void {
  dom.home.hidden = true;
  dom.stage.hidden = false;
}

const randomSeed = () => (Math.random() * 2 ** 31) | 0;

/** Leaves a game: back to the editor it was tested from, the map's online page, or the menu. */
function leaveGame(): void {
  const back = app.editorReturn;
  app.editorReturn = null;
  const mapPage = app.onlineReturn;
  app.onlineReturn = null;
  if (back) openEditor(back.map, back.id);
  else if (mapPage) void showOnline(false).openMap(mapPage.id, mapPage.level);
  else void showHome();
}

/** The online screens (maps shared by players, sign-in, publishing). */
function showOnline(list = true): OnlineScreen {
  closeScreens();
  enter('online');
  app.editorReturn = null;
  showPages();
  music.playSong('menu');
  const screen = new OnlineScreen(dom.home, online(), {
    back: () => void showHome(),
    playRanked,
    playFree: (m) => {
      app.onlineReturn = { id: m.id };
      startGame({
        mapId: `online:${m.id}`,
        map: m.map,
        base: m.map.rules.base,
        cos: m.map.players.map((p) => p.co ?? null),
        tagCos: m.map.players.map((p) => p.tagCo ?? null),
        ai: m.map.players.map((p, i) => p.ai ?? i > 0),
        seed: randomSeed(),
      });
    },
    edit: (m) => openEditor(m.map),
    published: (localId, id) => rememberPublished(localId, id),
  });
  app.screens.online = screen;
  // Exposed for automated browser tests.
  (window as unknown as { awmOnline: unknown }).awmOnline = screen;
  screen.render();
  if (list) void screen.browse();
  return screen;
}

/** A ranked game against the computer: the service hands out the seed, the game is sent when it ends. */
async function playRanked(m: PublishedMap, level: AiLevel, co: string | null): Promise<void> {
  const ticket = await online().startRun(m.id, level);
  const setup = rankedSetup(`online:${m.id}`, m.map, ticket.seed, level, [co]);
  const ranked: RankedGame = { ticket, startedAt: Date.now() };
  app.onlineReturn = { id: m.id, level };
  saveGame({ setup, log: [], ranked });
  openSession(new Session(setup), ranked);
}

/** Opens the editor on a map (a copy is edited; `id` keeps saving to the same stored map). */
function openEditor(map: MapDef, id = newMapId()): void {
  closeScreens();
  enter('editor');
  showBoard();
  const editor = new EditorScreen(pixi(), structuredClone(map), id, {
    quit: () => void showHome(),
    publish: (m, localId) => showOnline(false).publish(m, localId, publishedId(localId)),
    test: (setup, back) => {
      app.editorReturn = back;
      startGame(setup);
    },
  });
  app.screens.editor = editor;
  music.playSong('editor');
  // Exposed for automated browser tests.
  (window as unknown as { awmEditor: unknown }).awmEditor = editor;
}

/** First screen without any game: the player imports their own copies. */
export function showImport(): void {
  closeScreens();
  enter('import');
  showPages();
  const screen = new ImportScreen(
    dom.home,
    {
      imported: () => void kitsChanged(),
      // The title is dressed by the ROMs just imported: their kits first.
      done: () => void app.kitsReady.then(() => showTitle()),
    },
    [],
  );
  app.screens.import = screen;
  screen.render();
}

/** What the title shows behind the logo: the main ROM's menu wallpaper, else one of its maps, else our grid. */
async function titleSource(game: GameId | null): Promise<SceneSource> {
  if (!game) return { kind: 'none' };
  const ui = await loadUi(game);
  if (ui?.backdrop) return { kind: 'backdrop', backdrop: ui.backdrop };
  const art = app.artKits.find((k) => k.game === game);
  const map = art && titleMap(await loadMissions(), game);
  return art && map ? { kind: 'map', art, map } : { kind: 'none' };
}

/** The title screen, dressed by the main ROM; any key, button or touch goes on to the menu. */
export async function showTitle(): Promise<void> {
  const follow = followingHistory();
  if (bootScreen(romBoot()) === 'import') return showImport();
  const nav = app.nav;
  const game = mainRom();
  const source = await titleSource(game);
  // Another screen opened while the scene was read.
  if (nav !== app.nav) return;
  closeScreens();
  enter('title', follow);
  showPages();
  app.screens.title = new TitleScreen(dom.home, game === 'awds' ? 'nds' : 'gba', source, () => void showHome());
  music.playSongOf('title', game);
}

/** The main menu, dressed by the main ROM like the title; B / Escape goes back to the title. */
export async function showHome(): Promise<void> {
  const follow = followingHistory();
  const nav = app.nav;
  const game = mainRom();
  if (app.menuSource?.game !== game) {
    const source = await titleSource(game);
    if (nav !== app.nav) return;
    app.menuSource = { game, source };
  }
  closeScreens();
  enter('menu', follow);
  app.editorReturn = null;
  showPages();
  app.screens.menu = new MainMenu(
    dom.home,
    game === 'awds' ? 'nds' : 'gba',
    app.menuSource.source,
    menuEntries(loadGame() !== null),
    {
      pick: (e) => {
        app.lastEntry = e;
        if (e === 'continue') resumeGame();
        else if (e === 'campaign' || e === 'versus') showSetup(e);
        else if (e === 'editor') showSetup('maps');
        else if (e === 'online') showOnline();
        else if (e === 'options') showOptions();
        else showCredits();
      },
      back: () => void showTitle(),
      sound: (use) => music.effect(use),
      turned: (e) => {
        app.lastEntry = e;
        void showHome();
      },
    },
    app.lastEntry,
  );
  music.playSong('menu');
}

/** Opens the saved game again; false when there is none or it cannot be replayed (a damaged save). */
function resumeGame(): boolean {
  const saved = loadGame();
  if (!saved) return false;
  let session: Session;
  try {
    session = Session.replay(saved.setup, saved.log);
  } catch (e) {
    console.error('saved game not replayed', e);
    return false;
  }
  openSession(session, saved.ranked ?? null);
  return true;
}

/** Campaign, free battle or the editor's maps: the game setup page. */
function showSetup(mode: SetupMode): void {
  closeScreens();
  enter(mode);
  app.editorReturn = null;
  showPages();
  const page = new HomeScreen(
    dom.home,
    app.theme,
    {
      start: startGame,
      romsChanged: () => void kitsChanged(),
      edit: (map, id) => openEditor(map ?? newMap(20, 14), id),
      myMaps: listMaps,
      removeMap: deleteMap,
      back: () => void showHome(),
    },
    mode,
  );
  app.screens.setup = page;
  page.render();
  music.playSong('menu');
}

function showOptions(): void {
  closeScreens();
  enter('options');
  showPages();
  app.screens.options = new OptionsScreen(dom.home, {
    settings: () => app.settings,
    change: applySettings,
    romsHtml: () => romsHtml(romsView()),
    romCommand: (el) => {
      if (el.dataset.cmd) void romCommand(el.dataset.cmd, el.dataset.id as GameId, showImport);
    },
    addRoms: (files) => void addRoms(files),
    back: () => void showHome(),
    sound: (use) => music.effect(use),
  });
  music.playSong('menu');
}

function showCredits(): void {
  closeScreens();
  enter('credits');
  showPages();
  app.screens.credits = new CreditsScreen(dom.home, () => void showHome());
  music.playSong('menu');
}

function startGame(setup: GameSetup): void {
  const session = new Session(setup);
  saveGame({ setup, log: [] });
  openSession(session);
}

function openSession(session: Session, ranked: RankedGame | null = null): void {
  closeScreens();
  enter('game');
  showBoard();
  const game = new GameScreen(pixi(), session, ranked, {
    leave: leaveGame,
    start: startGame,
    playRanked,
    setting: (el) => {
      const next = applySettingsClick(app.settings, el);
      if (next) applySettings(next);
    },
  });
  app.screens.game = game;
  // Exposed for automated browser tests.
  (window as unknown as { awm: unknown }).awm = game;
}

/** The screen of a history entry the browser went back or forward to. */
export function openFromHistory(next: Screen): void {
  if (next === 'title' || next === 'import') void showTitle();
  else if (next === 'game' && resumeGame()) return;
  else if (next === 'online') showOnline();
  else if (next === 'campaign' || next === 'versus' || next === 'maps') showSetup(next);
  else if (next === 'options') showOptions();
  else if (next === 'credits') showCredits();
  else void showHome();
}

/** What the keyboard and the gamepad drive: the screen on view. */
export const keyTarget: KeyTarget = {
  get ctrl() {
    const { editor, game } = app.screens;
    const ctrl = editor?.ctrl ?? game?.ctrl;
    // `modalKey` takes every key while neither is open.
    if (!ctrl) throw new Error('no board on screen');
    return ctrl;
  },
  anyButton: () => !!app.screens.title?.key('Enter'),
  modalKey: (key) => {
    const { title, import: importing, menu, setup, options, credits, online: onlineScreen, editor, game } = app.screens;
    const screen = title ?? importing ?? menu ?? setup ?? options ?? credits ?? onlineScreen;
    if (screen) return screen.key(key);
    if (editor) return editor.ui.key(key);
    return !game || game.battleKey(key) || game.ui.modalKey(key);
  },
  zoom: (f) => {
    const cam = app.screens.editor?.camera ?? app.screens.game?.camera;
    cam?.zoomAt(f, cam.viewW / 2, cam.viewH / 2);
  },
  menu: () => (app.screens.editor ? app.screens.editor.ui.open('menu') : app.screens.game?.ctrl.openMainMenu()),
};
