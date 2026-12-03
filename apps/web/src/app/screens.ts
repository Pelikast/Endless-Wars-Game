/**
 * The screens and the moves between them: import → title → menu → the pages,
 * the game, the editor and the online screens. Each `show…` closes the screen
 * on view, records the move in the browser history (`enter`) and opens its own.
 */
import type { AiLevel } from '@awm/ai';
import type { GameId, MapDef } from '@awm/engine';
import { computerArmies, isMissionId, OnlineError, rankedSetup, type PublishedMap } from '@awm/online';
import { pickTitleMap } from '../brand/title-maps.js';
import type { SceneSource } from '../brand/title-scene.js';
import { newMap } from '../editor/doc.js';
import { deleteMap, listMaps, newMapId } from '../editor/store.js';
import { restartOf } from '../game/restart.js';
import { Session, type GameSetup } from '../game/session.js';
import type { KeyTarget } from '../input/keyboard.js';
import { online, publishedId, rememberPublished, type RankedGame } from '../online/client.js';
import { missionBoards, rankedMissionSetup } from '../online/mission-runs.js';
import { mapPicture } from '../render/map-picture.js';
import type { BoardTheme } from '../render/theme.js';
import { loadMissions } from '../rom/store.js';
import { loadGame, saveGame } from '../settings.js';
import { bootScreen, menuEntries, type Screen } from '../ui/boot.js';
import { CreditsScreen } from '../ui/credits.js';
import { CampaignScreen } from '../ui/setup/campaign.js';
import { MapsScreen } from '../ui/setup/maps.js';
import { ImportScreen } from '../ui/import-screen.js';
import { MainMenu } from '../ui/main-menu.js';
import { OnlineScreen } from '../ui/online/screen.js';
import { OptionsScreen } from '../ui/options-screen.js';
import { PrivacyScreen } from '../ui/privacy.js';
import { applySettingsClick } from '../ui/settings-ui.js';
import { TitleScreen } from '../ui/title-screen.js';
import { applySettings } from './apply-settings.js';
import { gameStarted, saveOptions } from './cloud-saves.js';
import { app, dom, music } from './context.js';
import { EditorScreen } from './editor-screen.js';
import { GameScreen } from './game-screen.js';
import { enter, followingHistory, type HistoryFollower } from './history.js';
import { hideMenuBanner, showMenuBanner, welcomed, welcomeNext, welcoming } from './menu-notes.js';
import { addRoms, kitsChanged, mainRom, romBoot, romCommand, romsView } from './roms.js';

/** The Pixi application, which `boot` creates before any screen with a board opens. */
function pixi() {
  if (!app.pixi) throw new Error('the board is not ready');
  return app.pixi;
}

/** Closes the screen on view; a screen still loading what it shows gives up (`app.nav`). */
function closeScreens(): void {
  app.nav++;
  hideMenuBanner();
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
  else if (mapPage) void showOnline(false).then((screen) => screen?.openMap(mapPage.id, mapPage.level));
  else void showHome();
}

/** The community maps screen (maps shared by players, sign-in, publishing); null when another screen opened meanwhile. */
async function showOnline(list = true): Promise<OnlineScreen | null> {
  const follow = followingHistory();
  const scene = await menuScene();
  if (!scene) return null;
  closeScreens();
  enter('online', follow);
  app.editorReturn = null;
  showPages();
  music.playSong('menu');
  const screen = new OnlineScreen(dom.home, scene.platform, scene.source, online(), {
    ...screenHooks(),
    playRanked,
    playFree: (m) => {
      app.onlineReturn = { id: m.id };
      startGame({
        mapId: `online:${m.id}`,
        map: m.map,
        base: m.map.rules.base,
        cos: m.map.players.map((p) => p.co ?? null),
        tagCos: m.map.players.map((p) => p.tagCo ?? null),
        ai: computerArmies(m.map),
        seed: randomSeed(),
      });
    },
    edit: (m) => openEditor(m.map),
    published: (localId, id) => rememberPublished(localId, id),
    privacy: () => void showPrivacy(() => void showOnline()),
  });
  app.screens.online = screen;
  window.awmOnline = screen;
  if (list) void screen.browse();
  return screen;
}

/** A ranked game against the computer: the service hands out the seed, the game is sent when it ends. */
async function playRanked(m: PublishedMap, level: AiLevel, co: string | null): Promise<void> {
  const ticket = await online().startRun(m.id, level);
  const setup = rankedSetup(`online:${m.id}`, m.map, ticket.seed, level, ticket.aiRevision, [co]);
  const ranked: RankedGame = { ticket, startedAt: Date.now() };
  app.onlineReturn = { id: m.id, level };
  saveGame({ setup, log: [], ranked, startedAt: ranked.startedAt });
  gameStarted();
  openSession(new Session(setup), ranked, ranked.startedAt);
}

/** Opens the editor on a map (a copy is edited; `id` keeps saving to the same stored map). */
function openEditor(map: MapDef, id = newMapId()): void {
  closeScreens();
  enter('editor');
  showBoard();
  const editor = new EditorScreen(pixi(), structuredClone(map), id, {
    quit: () => void showHome(),
    publish: (m, localId) => void showOnline(false).then((screen) => screen?.publish(m, localId, publishedId(localId))),
    test: (setup, back) => {
      app.editorReturn = back;
      startGame(setup);
    },
  });
  app.screens.editor = editor;
  music.playSong('editor');
  window.awmEditor = editor;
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
      // The title is dressed by the ROMs just imported: their kits first; the menu then welcomes the player.
      done: () => {
        welcomeNext();
        void app.kitsReady.then(() => showTitle());
      },
    },
    [],
  );
  app.screens.import = screen;
  screen.render();
}

/** One of the missions of the player's ROMs, picked at random and drawn by `theme` (the board's), else our grid. */
async function mapSource(theme: BoardTheme): Promise<SceneSource> {
  const map = pickTitleMap(await loadMissions(), Math.random);
  return map ? { kind: 'map', picture: mapPicture(pixi().renderer, theme, map) } : { kind: 'none' };
}

/** The title screen over the menus' map, in the main ROM's screen shape and music; any key, button or touch goes on to the menu. */
export async function showTitle(): Promise<void> {
  const follow = followingHistory();
  if (bootScreen(romBoot()) === 'import') return showImport();
  const scene = await menuScene();
  if (!scene) return;
  closeScreens();
  enter('title', follow);
  showPages();
  app.screens.title = new TitleScreen(dom.home, scene.platform, scene.source, () => void showHome());
  music.playSongOf('title', mainRom());
}

/** The main menu, dressed by the main ROM like the title; B / Escape goes back to the title. */
export async function showHome(): Promise<void> {
  const follow = followingHistory();
  const scene = await menuScene();
  if (!scene) return;
  closeScreens();
  enter('menu', follow);
  app.editorReturn = null;
  showPages();
  app.screens.menu = new MainMenu(
    dom.home,
    scene.platform,
    scene.source,
    menuEntries(loadGame() !== null),
    {
      pick: (e) => {
        app.lastEntry = e;
        welcomed();
        if (e === 'continue') resumeGame();
        else if (e === 'campaign') void showCampaign();
        else if (e === 'editor') void showMaps();
        else if (e === 'online') void showOnline();
        else if (e === 'options') void showOptions();
        else void showCredits();
      },
      back: () => void showTitle(),
      sound: (use) => music.effect(use),
    },
    welcoming() ? 'campaign' : app.lastEntry,
    welcoming(),
  );
  showMenuBanner(app.roms.records.length > 0 || app.roms.extracted.length > 0);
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
  openSession(session, saved.ranked ?? null, saved.startedAt ?? Date.now());
  return true;
}

/**
 * The moving scene of the title and the menus, a mission map drawn once per
 * board theme (a graphics setting or a ROM change makes a new one); null when
 * another screen opened while it was read.
 */
async function menuScene(): Promise<{ platform: 'gba' | 'nds'; source: SceneSource } | null> {
  const nav = app.nav;
  const theme = app.theme;
  if (app.menuSource?.theme !== theme) {
    const source = await mapSource(theme);
    if (nav !== app.nav) return null;
    app.menuSource = { theme, source };
  }
  return { platform: mainRom() === 'awds' ? 'nds' : 'gba', source: app.menuSource.source };
}

async function showCampaign(): Promise<void> {
  const follow = followingHistory();
  const scene = await menuScene();
  if (!scene) return;
  closeScreens();
  enter('campaign', follow);
  app.editorReturn = null;
  showPages();
  app.screens.campaign = new CampaignScreen(dom.home, scene.platform, scene.source, {
    ...screenHooks(),
    start: startGame,
    armyColor: (army) => app.theme.armyColor(army),
    boards: missionBoards(),
  });
  music.playSong('menu');
}

/** What every screen of the menu shares: sounds, back to the menu. */
const screenHooks = () => ({ sound: (use: string) => music.effect(use), back: () => void showHome() });

/** The editor's maps: new, edit, delete. */
async function showMaps(): Promise<void> {
  const follow = followingHistory();
  const scene = await menuScene();
  if (!scene) return;
  closeScreens();
  enter('maps', follow);
  app.editorReturn = null;
  showPages();
  app.screens.maps = new MapsScreen(dom.home, scene.platform, scene.source, {
    ...screenHooks(),
    edit: (map, id) => openEditor(map ?? newMap(20, 14), id),
    myMaps: listMaps,
    removeMap: deleteMap,
    armyColor: (army) => app.theme.armyColor(army),
  });
  music.playSong('menu');
}

async function showOptions(): Promise<void> {
  const follow = followingHistory();
  const scene = await menuScene();
  if (!scene) return;
  closeScreens();
  enter('options', follow);
  showPages();
  app.screens.options = new OptionsScreen(dom.home, scene.platform, scene.source, {
    ...screenHooks(),
    settings: () => app.settings,
    change: applySettings,
    roms: romsView,
    romCommand: (cmd: string, game: GameId) => void romCommand(cmd, game, showImport),
    addRoms: (files: File[]) => void addRoms(files),
    ...saveOptions(),
  });
  music.playSong('menu');
}

async function showCredits(): Promise<void> {
  const follow = followingHistory();
  const scene = await menuScene();
  if (!scene) return;
  closeScreens();
  enter('credits', follow);
  showPages();
  app.screens.credits = new CreditsScreen(dom.home, scene.platform, scene.source, { ...screenHooks(), privacy: () => void showPrivacy(() => void showCredits()) });
  music.playSong('menu');
}

/** Privacy and rules; `back` returns where it was opened from (the Credits or the online screen). */
async function showPrivacy(back: () => void): Promise<void> {
  const follow = followingHistory();
  const scene = await menuScene();
  if (!scene) return;
  closeScreens();
  enter('privacy', follow);
  showPages();
  app.screens.privacy = new PrivacyScreen(dom.home, scene.platform, scene.source, { ...screenHooks(), back });
  music.playSong('menu');
}

/** Starts a game; on a mission of the player's ROM, the server's seed first when it counts for its leaderboard. */
function startGame(setup: GameSetup): void {
  if (!isMissionId(setup.mapId)) return openGame(setup);
  const nav = app.nav;
  void loadMissions()
    .then((list) => {
      const mission = list.find((m) => m.id === setup.mapId);
      return mission ? rankedMissionSetup(setup, mission) : setup;
    })
    .then((ranked) => {
      // Another screen opened while the server was asked: that choice stands.
      if (nav === app.nav) openGame(ranked);
    });
}

function openGame(setup: GameSetup): void {
  const session = new Session(setup);
  const startedAt = Date.now();
  saveGame({ setup, log: [], startedAt });
  gameStarted();
  openSession(session, null, startedAt);
}

/**
 * The game on screen anew from its beginning (Play again, Restart, `restartOf`), through the
 * path a game of its kind starts by: `playRanked` for a ranked game, `startGame` for any other.
 */
async function startAgain(setup: GameSetup, ranked: RankedGame | null): Promise<void> {
  const again = restartOf(setup, ranked, randomSeed());
  if (again.kind === 'local') return startGame(again.setup);
  const m = await online().get(again.mapId);
  if (!m) throw new OnlineError('notFound');
  await playRanked(m, again.level, again.co);
}

function openSession(session: Session, ranked: RankedGame | null, startedAt: number): void {
  closeScreens();
  enter('game');
  showBoard();
  const game = new GameScreen(pixi(), session, ranked, {
    leave: leaveGame,
    again: startAgain,
    next: startGame,
    setting: (el) => {
      const next = applySettingsClick(app.settings, el);
      if (next) applySettings(next);
    },
  }, startedAt);
  app.screens.game = game;
  window.awm = game;
}

/** The screen of a history entry the browser went back or forward to. */
function openFromHistory(next: Screen): void {
  if (next === 'title' || next === 'import') void showTitle();
  else if (next === 'game' && resumeGame()) return;
  else if (next === 'online') void showOnline();
  else if (next === 'campaign') void showCampaign();
  else if (next === 'maps') void showMaps();
  else if (next === 'options') void showOptions();
  else if (next === 'credits') void showCredits();
  else if (next === 'privacy') void showPrivacy(() => void showCredits());
  else void showHome();
}

/**
 * The browser's Back and Forward buttons: Back first goes up the levels of the page on view
 * (a window, a question, a series' missions) as its ◀ and Escape do, then leaves it.
 */
export const historyFollower: HistoryFollower = {
  open: openFromHistory,
  stepBack: () => {
    const { campaign, maps, options, credits, online: onlineScreen } = app.screens;
    return (campaign ?? maps ?? options ?? credits ?? onlineScreen)?.stepBack() ?? false;
  },
};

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
    const { title, import: importing, menu, campaign, maps, options, credits, privacy, online: onlineScreen, editor, game } = app.screens;
    const screen = title ?? importing ?? menu ?? campaign ?? maps ?? options ?? credits ?? privacy ?? onlineScreen;
    if (screen) return screen.key(key);
    if (editor) return editor.ui.key(key);
    // A window opened from the top bar takes the keys, even over a dialogue.
    return !game || (game.ui.modal ? game.ui.modalKey(key) : game.battleKey(key) || game.ui.modalKey(key));
  },
  zoom: (f) => {
    const cam = app.screens.editor?.camera ?? app.screens.game?.camera;
    cam?.zoomAt(f, cam.viewW / 2, cam.viewH / 2);
  },
  menu: () => (app.screens.editor ? app.screens.editor.ui.open('menu') : app.screens.game?.ctrl.openMainMenu()),
  topView: () => app.screens.game?.display.toggleTop(),
  wholeMap: () => (app.screens.editor ?? app.screens.game?.display)?.toggleWhole(),
};
