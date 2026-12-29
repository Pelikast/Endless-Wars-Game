/**
 * The screens and the moves between them: import → title → menu → the pages,
 * the game, the editor and the online screens. Each `show…` closes the screen
 * on view, records the move in the browser history (`enter`) and opens its own.
 */
import type { AiLevel } from '@awm/ai';
import type { Action, BugFixes, GameId, MapDef } from '@awm/engine';
import { computerArmies, isMissionId, OnlineError, RULES_REVISION, type MatchSummary, type PublishedMap } from '@awm/online';
import { pickTitleMap } from '../brand/title-maps.js';
import type { SceneSource } from '../brand/title-scene.js';
import { newMap } from '../editor/doc.js';
import { Editor } from '../editor/editor.js';
import { deleteMap, listMaps, newMapId } from '../editor/store.js';
import { rememberedBugFixes } from '../game/setup-draft.js';
import { restartOf } from '../game/restart.js';
import type { DeviceSession } from '../game/device-session.js';
import type { MatchSession } from '../game/match-session.js';
import { randomSeed, Session, type GameSetup } from '../game/session.js';
import { online, publishedId, rememberPublished, type RankedGame } from '../online/client.js';
import { inviteOf, keepInvite } from '../online/invites.js';
import { isUnreachable, startMapRun } from '../online/map-runs.js';
import { matches } from '../online/matches.js';
import { missionBoards, rankedMissionSetup } from '../online/mission-runs.js';
import { mapPicture } from '../render/map-picture.js';
import type { BoardTheme } from '../render/theme.js';
import { loadMissions } from '../rom/store.js';
import { loadGame, saveGame, type SavedGame } from '../settings.js';
import { bootScreen, menuEntries, type Screen } from '../ui/boot.js';
import { CreditsScreen } from '../ui/credits.js';
import { challengeName } from '../ui/daily/label.js';
import { DailyScreen } from '../ui/daily/screen.js';
import { CampaignScreen } from '../ui/setup/campaign.js';
import { MapsScreen } from '../ui/setup/maps.js';
import { ImportScreen } from '../ui/import-screen.js';
import { MainMenu } from '../ui/main-menu.js';
import type { SignInReturn } from '../ui/account.js';
import { BattlesScreen } from '../ui/online/battles.js';
import { OnlineScreen } from '../ui/online/screen.js';
import { battlesReturn, onlineReturn, type OnlinePlace } from '../ui/online/sign-in-return.js';
import { OptionsScreen } from '../ui/options-screen.js';
import { PrivacyScreen } from '../ui/privacy.js';
import { applySettingsClick } from '../ui/settings-ui.js';
import { TitleScreen } from '../ui/title-screen.js';
import { applySettings } from './apply-settings.js';
import { gameSaved, gameStarted, saveOptions } from './cloud-saves.js';
import { app, dom, music } from './context.js';
import { dailyHooks } from './daily.js';
import { EditorScreen } from './editor-screen.js';
import { dropLink, followLink, pendingLink } from './deep-links.js';
import { GameScreen, type GameScreenHooks, type ResumedGame } from './game-screen.js';
import { loadBattle, watchBattle } from './match-screen.js';
import { battleMaps } from './battle-maps.js';
import { enter, followingHistory, type HistoryFollower } from './history.js';
import { gameInProgress } from './in-progress.js';
import { portrait } from './portraits.js';
import { hideMenuBanner, showMenuBanner, welcomed, welcomeNext, welcoming } from './menu-notes.js';
import { closeNotifyCard, notifyOptions, offerNotify, onWorkerMessage, renewNotify, setBattleBadge } from './notifications.js';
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

/** A game starting now says which rules it began with (`GameSetup.rulesRevision`); a resumed one keeps its own. */
const starting = (setup: GameSetup): GameSetup => ({ ...setup, rulesRevision: RULES_REVISION });

/**
 * Where a game is kept while it is played: the device's one slot, behind Continue (and from there
 * the cloud), or none for an editor test-play, a game thrown away when left, which leaves the
 * game in progress where it was.
 */
type Slot = 'device' | 'none';

/** Keeps a game as it stands in its slot (`GameScreenHooks.keep`). */
function keeper(slot: Slot): (game: SavedGame | null, action?: Action) => void {
  if (slot === 'none') return () => {};
  return (game, action) => {
    saveGame(game);
    gameSaved(action, game === null);
  };
}

/** Where leaving the game leads: back to the editor it was tested from, the map's online page, or the menu. */
function wayOut(): () => void {
  const back = app.editorReturn;
  app.editorReturn = null;
  const mapPage = app.onlineReturn;
  app.onlineReturn = null;
  if (back) return () => showEditor(back.editor, back.id);
  if (mapPage?.daily) return () => void showDaily(false).then((screen) => screen?.openChallenge(mapPage.id, mapPage.level));
  if (mapPage) return () => void showOnline(false).then((screen) => screen?.openMap(mapPage.id, mapPage.level, mapPage.fixBugs));
  return () => void showHome();
}

/** The community maps screen (maps shared by players, publishing); null when another screen opened meanwhile. */
async function showOnline(list = true): Promise<OnlineScreen | null> {
  const scene = await enterPage('online', true);
  if (!scene) return null;
  music.playSong('menu');
  const screen = new OnlineScreen(dom.home, scene.platform, scene.source, online(), {
    ...screenHooks(),
    inProgress: gameInProgress,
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
    signIn: (place) => showSignIn(onlineReturn(place, { resume: resumeOnline, leave: () => void showHome() })),
  });
  app.screens.online = screen;
  window.awmOnline = screen;
  if (list) void screen.browse();
  return screen;
}

/** The challenge of the day; null when another screen opened meanwhile. */
async function showDaily(list = true): Promise<DailyScreen | null> {
  const scene = await enterPage('daily', true);
  if (!scene) return null;
  music.playSong('menu');
  const moves = {
    back: () => void showHome(),
    play: (m: PublishedMap, level: AiLevel) => playRanked(m, level, null),
    signIn: (id: string) => {
      const again = () => void showDaily(false).then((screen) => screen?.openChallenge(id));
      showSignIn({ done: again, cancel: again });
    },
  };
  const screen = new DailyScreen(dom.home, scene.platform, scene.source, online(), dailyHooks(moves));
  app.screens.daily = screen;
  window.awmDaily = screen;
  if (list) void screen.browse();
  return screen;
}

function resumeOnline(place: OnlinePlace): void {
  void showOnline(false).then((screen) => screen?.restore(place));
}

/** Signing in, asked by another screen: Options on its Account tab with the window open; `back` says where both ways out lead. */
function showSignIn(back: SignInReturn): void {
  void showOptions({ signIn: back });
}

/** The player's online battles (the main menu's entry, or a battle link); null when another screen opened meanwhile. */
async function showBattles(): Promise<BattlesScreen | null> {
  const scene = await enterPage('battles', true);
  if (!scene) return null;
  music.playSong('menu');
  const screen = new BattlesScreen(dom.home, scene.platform, scene.source, matches(), online(), {
    ...screenHooks(),
    back: () => void showHome(),
    maps: battleMaps,
    missions: loadMissions,
    armyColor: (army) => app.theme.armyColor(army),
    open: openBattle,
    link: pendingLink,
    dropLink,
    inviteOf,
    keepInvite,
    signIn: (tab) => showSignIn(battlesReturn(tab, { resume: (on) => void showBattles().then((s) => s?.openTab(on)), dropLink })),
  });
  app.screens.battles = screen;
  window.awmBattles = screen;
  return screen;
}

/**
 * Battle notices: the browser's subscription renewed at start; a notice
 * tapped while the game is open leads to its battle, unless a game is on screen (the Battles screen lists it).
 */
export function followNotices(): void {
  renewNotify();
  onWorkerMessage((m) => {
    if (m.type !== 'awm-open' || app.screens.game) return;
    followLink({ kind: 'match', id: m.match });
    void showBattles();
  });
}

/** An online battle on the game screen: no save, rank or restart (its server holds it); leaving goes back to the Battles screen. */
async function openBattle(id: string, known?: MatchSummary): Promise<void> {
  const nav = app.nav;
  const session = await loadBattle(id, known?.base ?? 'aw2', known);
  if (nav !== app.nav) return;
  let stop = () => {};
  let ended = 0;
  const game = showGame(session, null, Date.now(), {
    ...gameHooks('none'),
    leave: () => void showBattles(),
    // The seat ended a turn: the notifications' question, once ever.
    keep: () => {
      if (session.turnsEnded > ended) offerNotify();
      ended = session.turnsEnded;
    },
    closed: () => {
      stop();
      closeNotifyCard();
    },
  });
  stop = watchBattle(game.ctrl);
}

/** A ranked game against the computer: the service hands out the seed (else the device), the game is kept until it is sent. */
async function playRanked(m: Pick<PublishedMap, 'id' | 'version' | 'map' | 'dailyOn'>, level: AiLevel, co: string | null, fixBugs?: BugFixes): Promise<void> {
  const run = await startMapRun(m, level, co, fixBugs);
  const setup = starting(run.setup);
  const { ranked } = run;
  // Restart passes the game's own fixes: the choice made on the map's page is still the one remembered.
  const wanted = app.onlineReturn?.id === m.id ? app.onlineReturn.fixBugs : fixBugs;
  app.onlineReturn = { id: m.id, level, fixBugs: rememberedBugFixes(wanted, ranked.ticket.fixBugs, m.map.rules.base), daily: !!m.dailyOn };
  saveGame({ setup, log: [], ranked, startedAt: ranked.startedAt });
  gameStarted();
  openSession(new Session(setup), ranked, ranked.startedAt, 'device');
}

/** Opens the editor on a map (a copy is edited; `id` keeps saving to the same stored map). */
function openEditor(map: MapDef, id = newMapId()): void {
  showEditor(new Editor(structuredClone(map)), id);
}

/** The editor on screen with `doc`, its map and history (the same one again after a test-play). */
function showEditor(doc: Editor, id: string): void {
  closeScreens();
  enter('editor');
  showBoard();
  const editor = new EditorScreen(pixi(), doc, id, {
    quit: () => void showHome(),
    publish: (m, localId) => void showOnline(false).then((screen) => screen?.publish(m, localId, publishedId(localId))),
    test: (setup, back) => {
      app.editorReturn = back;
      startGame(setup, 'none');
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
      wish: () => app.settings,
      howto: (open) => enter(open ? 'howto' : 'import'),
    },
    [],
  );
  app.screens.import = screen;
  screen.render();
}

/** What the title and the menus' pages are drawn over: the main ROM's screen shape and the moving map. */
interface MenuScene {
  platform: 'gba' | 'nds';
  source: SceneSource;
}

/** One of the missions of the player's ROMs, picked at random and drawn by `theme` (the board's), else our grid. */
async function mapSource(theme: BoardTheme): Promise<SceneSource> {
  const map = pickTitleMap(await loadMissions(), Math.random);
  return map ? { kind: 'map', picture: mapPicture(pixi().renderer, theme, map) } : { kind: 'none' };
}

/** The title screen over the menus' map, in the main ROM's screen shape and music; any key, button or touch goes on to the menu. */
export async function showTitle(): Promise<void> {
  if (bootScreen(romBoot()) === 'import') return showImport();
  // A battle link waits for the player's first ROM: the Battles screen answers it (signing in first if needed).
  if (pendingLink()) return void showBattles();
  const scene = await enterPage('title', false);
  if (!scene) return;
  app.screens.title = new TitleScreen(dom.home, scene.platform, scene.source, () => void showHome());
  music.playSongOf('title', mainRom());
}

/** The main menu, dressed by the main ROM like the title; B / Escape goes back to the title. */
export async function showHome(): Promise<void> {
  if (pendingLink()) return void showBattles();
  const scene = await enterPage('menu', true);
  if (!scene) return;
  const dailyOn = loadGame()?.ranked?.dailyOn;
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
        else if (e === 'daily') void showDaily();
        else if (e === 'campaign') void showCampaign();
        else if (e === 'editor') void showMaps();
        else if (e === 'online') void showOnline();
        else if (e === 'battles') void showBattles();
        else if (e === 'options') void showOptions();
        else void showCredits();
      },
      back: () => void showTitle(),
      sound: (use) => music.effect(use),
    },
    welcoming() ? 'campaign' : app.lastEntry,
    welcoming(),
    dailyOn ? challengeName(dailyOn) : null,
  );
  showMenuBanner(app.roms.records.length > 0 || app.roms.extracted.length > 0);
  music.playSong('menu');
  void markBattles(app.screens.menu);
}

/** The Online battles entry carries the number of battles waiting for the player's turn (signed in). */
async function markBattles(menu: MainMenu): Promise<void> {
  if (!online().user()) return;
  try {
    const waiting = (await matches().list()).filter((m) => m.yourTurn).length;
    menu.setBadge('battles', waiting);
    setBattleBadge(waiting);
  } catch {
    // Offline or the server busy: the menu goes without its number.
  }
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
  const { ranked } = saved;
  // A challenge taken up again still leads back to its page.
  if (ranked?.dailyOn) app.onlineReturn = { id: ranked.ticket.mapId, level: ranked.ticket.level, daily: true };
  openSession(session, ranked ?? null, saved.startedAt ?? Date.now(), 'device', saved);
  return true;
}

/**
 * Leaves the open screen for a page over the menus' moving scene (`menuScene`): the browser history
 * follows and the pages show; `leaveEditor` forgets the editor a test-play would return to. Null
 * when another screen opened while the scene was read.
 */
async function enterPage(screen: Screen, leaveEditor: boolean): Promise<MenuScene | null> {
  const follow = followingHistory();
  const scene = await menuScene();
  if (!scene) return null;
  closeScreens();
  enter(screen, follow);
  if (leaveEditor) app.editorReturn = null;
  showPages();
  return scene;
}

/**
 * The moving scene of the title and the menus, a mission map drawn once per
 * board theme (a graphics setting or a ROM change makes a new one); null when
 * another screen opened while it was read.
 */
async function menuScene(): Promise<MenuScene | null> {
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
  const scene = await enterPage('campaign', true);
  if (!scene) return;
  app.screens.campaign = new CampaignScreen(dom.home, scene.platform, scene.source, {
    ...screenHooks(),
    start: (setup) => startGame(setup),
    inProgress: gameInProgress,
    armyColor: (army) => app.theme.armyColor(army),
    boards: missionBoards(),
    portrait,
  });
  music.playSong('menu');
}

/** What every screen of the menu shares: sounds, back to the menu. */
const screenHooks = () => ({ sound: (use: string) => music.effect(use), back: () => void showHome() });

/** The editor's maps: new, edit, delete. */
async function showMaps(): Promise<void> {
  const scene = await enterPage('maps', true);
  if (!scene) return;
  app.screens.maps = new MapsScreen(dom.home, scene.platform, scene.source, {
    ...screenHooks(),
    edit: (map, id) => openEditor(map ?? newMap(20, 14), id),
    myMaps: listMaps,
    removeMap: deleteMap,
    armyColor: (army) => app.theme.armyColor(army),
  });
  music.playSong('menu');
}

/** Options; `account`: on its Account tab, with the sign-in window when another screen asked for it. */
async function showOptions(account?: { signIn?: SignInReturn }): Promise<void> {
  const scene = await enterPage('options', false);
  if (!scene) return;
  const screen = new OptionsScreen(dom.home, scene.platform, scene.source, {
    ...screenHooks(),
    settings: () => app.settings,
    change: applySettings,
    roms: romsView,
    romCommand: (cmd: string, game: GameId) => void romCommand(cmd, game, showImport),
    addRoms: (files: File[]) => void addRoms(files),
    ...saveOptions(),
    notify: notifyOptions,
    account: online(),
    privacy: (signIn) => void showPrivacy(() => void showOptions(signIn ? { signIn } : {})),
  });
  app.screens.options = screen;
  music.playSong('menu');
  if (account) screen.showAccount(account.signIn);
}

async function showCredits(): Promise<void> {
  const scene = await enterPage('credits', false);
  if (!scene) return;
  app.screens.credits = new CreditsScreen(dom.home, scene.platform, scene.source, { ...screenHooks(), privacy: () => void showPrivacy(() => void showCredits()) });
  music.playSong('menu');
}

/** Privacy and rules; `back` returns where it was opened from (the Credits or the Account tab). */
async function showPrivacy(back: () => void): Promise<void> {
  const scene = await enterPage('privacy', false);
  if (!scene) return;
  app.screens.privacy = new PrivacyScreen(dom.home, scene.platform, scene.source, { ...screenHooks(), back });
  music.playSong('menu');
}

/**
 * Starts a game in `slot`; on a mission of the player's ROM, the server's seed first when it counts
 * for its leaderboard (never for a test-play: the editor's maps are not missions).
 */
function startGame(setup: GameSetup, slot: Slot = 'device'): void {
  if (!isMissionId(setup.mapId)) return openGame(setup, slot);
  const nav = app.nav;
  void loadMissions()
    .then((list) => {
      const mission = list.find((m) => m.id === setup.mapId);
      return mission ? rankedMissionSetup(setup, mission) : setup;
    })
    .then((ranked) => {
      // Another screen opened while the server was asked: that choice stands.
      if (nav === app.nav) openGame(ranked, slot);
    });
}

function openGame(chosen: GameSetup, slot: Slot): void {
  const setup = starting(chosen);
  const session = new Session(setup);
  const startedAt = Date.now();
  if (slot === 'device') {
    saveGame({ setup, log: [], startedAt });
    gameStarted();
  }
  openSession(session, null, startedAt, slot);
}

/**
 * The game on screen anew from its beginning (Play again, Restart, `restartOf`), through the
 * path a game of its kind starts by: `playRanked` for a ranked game, `startGame` for any other.
 */
async function startAgain(setup: GameSetup, ranked: RankedGame | null, slot: Slot): Promise<void> {
  const again = restartOf(setup, ranked, randomSeed());
  if (again.kind === 'local') return startGame(again.setup, slot);
  // Offline, the map as it was just played stands for the published one.
  const m = await online()
    .get(again.mapId)
    .catch((e: unknown) => {
      if (ranked && isUnreachable(e)) return { id: again.mapId, version: ranked.ticket.version, map: setup.map, ...(ranked.dailyOn ? { dailyOn: ranked.dailyOn } : {}) };
      throw e;
    });
  if (!m) throw new OnlineError('notFound');
  await playRanked(m, again.level, again.co, again.fixBugs);
}

/** What a game on screen asks of the app when it is kept in `slot` (`GameScreenHooks`). */
function gameHooks(slot: Slot): GameScreenHooks {
  return {
    leave: () => wayOut()(),
    signIn: () => {
      const out = wayOut();
      showSignIn({ done: out, cancel: out });
    },
    again: (setup, ranked) => startAgain(setup, ranked, slot),
    // The next mission follows a finished game (nothing in progress to ask about), kept as any mission game.
    next: (setup) => startGame(setup),
    setting: (el) => {
      const next = applySettingsClick(app.settings, el);
      if (next) applySettings(next);
    },
    keep: keeper(slot),
  };
}

/** A game on screen, kept in `slot`; `resumed`: what a game taken up again had kept (dialogue scenes, guidance step, clocks). */
function openSession(session: Session, ranked: RankedGame | null, startedAt: number, slot: Slot, resumed?: ResumedGame): void {
  showGame(session, ranked, startedAt, gameHooks(slot), resumed);
}

function showGame(session: Session | MatchSession | DeviceSession, ranked: RankedGame | null, startedAt: number, hooks: GameScreenHooks, resumed?: ResumedGame): GameScreen {
  closeScreens();
  enter('game');
  showBoard();
  const game = new GameScreen(pixi(), session, ranked, hooks, startedAt, resumed);
  app.screens.game = game;
  window.awm = game;
  return game;
}

/** The screen of a history entry the browser went back or forward to. */
function openFromHistory(next: Screen): void {
  const { import: importing, options, privacy } = app.screens;
  // The import screen stays (its ticks and messages): only its page changes.
  if (importing && (next === 'import' || next === 'howto')) importing.showHowto(next === 'howto');
  // Privacy is left as its ◀ leaves it: it alone knows the Account tab and the sign-in it came from.
  else if (privacy && (next === 'options' || next === 'credits')) privacy.key('Escape');
  else if (next === 'title' || next === 'import' || next === 'howto') void showTitle();
  else if (next === 'game' && resumeGame()) return;
  else if (next === 'daily') void showDaily();
  else if (next === 'online') void showOnline();
  else if (next === 'battles') void showBattles();
  else if (next === 'campaign') void showCampaign();
  else if (next === 'maps') void showMaps();
  else if (next === 'options') void showOptions();
  else if (next === 'credits') void showCredits();
  // Forward again, from the screen it was opened from.
  else if (next === 'privacy') void showPrivacy(options ? () => void showOptions({}) : () => void showCredits());
  else void showHome();
}

/**
 * The browser's Back and Forward buttons: Back first goes up the levels of the page on view
 * (a window, a question, a series' missions) as its ◀ and Escape do, then leaves it.
 */
export const historyFollower: HistoryFollower = {
  open: openFromHistory,
  stepBack: () => {
    const { menu, daily, campaign, maps, options, credits, online: onlineScreen, battles } = app.screens;
    return (menu ?? daily ?? campaign ?? maps ?? options ?? credits ?? onlineScreen ?? battles)?.stepBack() ?? false;
  },
};
