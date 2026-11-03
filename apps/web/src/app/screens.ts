/**
 * The screens and the moves between them: import → title → menu → the pages,
 * the game, the editor and the online screens. Each `show…` closes the screen
 * on view, records the move in the browser history (`enter`) and opens its own.
 */
import type { AiLevel } from '@awm/ai';
import type { GameId, MapDef } from '@awm/engine';
import { rankedSetup, type PublishedMap } from '@awm/online';
import { pickTitleMap } from '../brand/title-maps.js';
import type { SceneSource } from '../brand/title-scene.js';
import { newMap } from '../editor/doc.js';
import { deleteMap, listMaps, newMapId } from '../editor/store.js';
import { computerArmies } from '../game/setup-draft.js';
import { Session, type GameSetup } from '../game/session.js';
import type { KeyTarget } from '../input/keyboard.js';
import { online, publishedId, rememberPublished, type RankedGame } from '../online/client.js';
import { loadMissions, loadUi } from '../rom/store.js';
import { loadGame, saveGame } from '../settings.js';
import { bootScreen, menuEntries, type Screen } from '../ui/boot.js';
import { CreditsScreen } from '../ui/credits.js';
import { CampaignScreen } from '../ui/setup/campaign.js';
import { MapsScreen } from '../ui/setup/maps.js';
import { VersusScreen } from '../ui/setup/versus.js';
import { ImportScreen } from '../ui/import-screen.js';
import { MainMenu } from '../ui/main-menu.js';
import { OnlineScreen } from '../ui/online/screen.js';
import { OptionsScreen } from '../ui/options-screen.js';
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
  else if (mapPage) void showOnline(false).then((screen) => screen?.openMap(mapPage.id, mapPage.level));
  else void showHome();
}

/** The online screen (maps shared by players, sign-in, publishing); null when another screen opened meanwhile. */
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
      // The title is dressed by the ROMs just imported: their kits first.
      done: () => void app.kitsReady.then(() => showTitle()),
    },
    [],
  );
  app.screens.import = screen;
  screen.render();
}

/** One of the main ROM's campaign maps in its graphics, picked at random, else our grid. */
async function mapSource(game: GameId | null): Promise<SceneSource> {
  const art = app.artKits.find((k) => k.game === game);
  const map = art && game ? pickTitleMap(await loadMissions(), game, Math.random) : null;
  return art && map ? { kind: 'map', art, map } : { kind: 'none' };
}

/** What the title shows behind the logo: Dual Strike's own menu wallpaper, else the menus' campaign map. */
async function titleSource(game: GameId | null): Promise<SceneSource | null> {
  const ui = game ? await loadUi(game) : null;
  return ui?.backdrop ? { kind: 'backdrop', backdrop: ui.backdrop } : ((await menuScene())?.source ?? null);
}

/** The title screen, dressed by the main ROM; any key, button or touch goes on to the menu. */
export async function showTitle(): Promise<void> {
  const follow = followingHistory();
  if (bootScreen(romBoot()) === 'import') return showImport();
  const nav = app.nav;
  const game = mainRom();
  const source = await titleSource(game);
  // Another screen opened while the scene was read.
  if (nav !== app.nav || !source) return;
  closeScreens();
  enter('title', follow);
  showPages();
  app.screens.title = new TitleScreen(dom.home, game === 'awds' ? 'nds' : 'gba', source, () => void showHome());
  music.playSongOf('title', game);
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
        if (e === 'continue') resumeGame();
        else if (e === 'campaign') void showCampaign();
        else if (e === 'versus') void showVersus();
        else if (e === 'editor') void showMaps();
        else if (e === 'online') void showOnline();
        else if (e === 'options') void showOptions();
        else void showCredits();
      },
      back: () => void showTitle(),
      sound: (use) => music.effect(use),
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
  openSession(session, saved.ranked ?? null, saved.startedAt ?? Date.now());
  return true;
}

/**
 * The moving scene of the menus (and of the title, but on Dual Strike), a
 * campaign map picked once per main ROM; null when another screen opened
 * while it was read.
 */
async function menuScene(): Promise<{ platform: 'gba' | 'nds'; source: SceneSource } | null> {
  const nav = app.nav;
  const game = mainRom();
  if (app.menuSource?.game !== game) {
    const source = await mapSource(game);
    if (nav !== app.nav) return null;
    app.menuSource = { game, source };
  }
  return { platform: game === 'awds' ? 'nds' : 'gba', source: app.menuSource.source };
}

/** What the campaign and free battle screens share: sounds, back to the menu, play, army colours. */
const pickHooks = () => ({
  ...screenHooks(),
  start: startGame,
  armyColor: (army: string) => app.theme.armyColor(army),
});

async function showCampaign(): Promise<void> {
  const follow = followingHistory();
  const scene = await menuScene();
  if (!scene) return;
  closeScreens();
  enter('campaign', follow);
  app.editorReturn = null;
  showPages();
  app.screens.campaign = new CampaignScreen(dom.home, scene.platform, scene.source, pickHooks());
  music.playSong('menu');
}

async function showVersus(): Promise<void> {
  const follow = followingHistory();
  const scene = await menuScene();
  if (!scene) return;
  closeScreens();
  enter('versus', follow);
  app.editorReturn = null;
  showPages();
  app.screens.versus = new VersusScreen(dom.home, scene.platform, scene.source, {
    ...pickHooks(),
    edit: (map, id) => openEditor(map, id),
    myMaps: listMaps,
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
  app.screens.credits = new CreditsScreen(dom.home, scene.platform, scene.source, screenHooks());
  music.playSong('menu');
}

function startGame(setup: GameSetup): void {
  const session = new Session(setup);
  const startedAt = Date.now();
  saveGame({ setup, log: [], startedAt });
  openSession(session, null, startedAt);
}

function openSession(session: Session, ranked: RankedGame | null, startedAt: number): void {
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
  }, startedAt);
  app.screens.game = game;
  window.awm = game;
}

/** The screen of a history entry the browser went back or forward to. */
export function openFromHistory(next: Screen): void {
  if (next === 'title' || next === 'import') void showTitle();
  else if (next === 'game' && resumeGame()) return;
  else if (next === 'online') void showOnline();
  else if (next === 'campaign') void showCampaign();
  else if (next === 'versus') void showVersus();
  else if (next === 'maps') void showMaps();
  else if (next === 'options') void showOptions();
  else if (next === 'credits') void showCredits();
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
    const { title, import: importing, menu, campaign, versus, maps, options, credits, online: onlineScreen, editor, game } = app.screens;
    const screen = title ?? importing ?? menu ?? campaign ?? versus ?? maps ?? options ?? credits ?? onlineScreen;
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
};
