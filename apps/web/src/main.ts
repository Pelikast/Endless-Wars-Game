/**
 * Starts the game: the board's Pixi application, the inputs, the frame loop,
 * then the first screen (import, title, or the menu with `?dev=norom`). The
 * screens and what they share live in `app/`.
 */
import { Application } from 'pixi.js';
import { applyStartSettings } from './app/apply-settings.js';
import { startCloudSaves } from './app/cloud-saves.js';
import { app, dom, music } from './app/context.js';
import { errorLog, watchErrors } from './app/error-log.js';
import { followHistory } from './app/history.js';
import { newVersionReady } from './app/menu-notes.js';
import { fitKeyboard } from './app/keyboard-fit.js';
import { pinPage } from './app/page-pin.js';
import { openScreen } from './app/problem-report.js';
import { pickBattle, pickTheme, refreshRoms, romBoot, updateStaleRoms } from './app/roms.js';
import { startRunQueue } from './app/run-queue.js';
import { keyTarget } from './app/key-target.js';
import { followNotices, historyFollower, showHome, showImport, showTitle } from './app/screens.js';
import { startUpdates, workerAvailable } from './app/updates.js';
import { GamepadInput } from './input/gamepad.js';
import { attachKeyboard } from './input/keyboard.js';
import { persistStorage } from './rom/files.js';
import { bootScreen } from './ui/boot.js';
import './style.css';
import './editor.css';
import './ui/menus.css';
import './ui/setup/replace.css';
import './ui/privacy.css';
import './ui/first-visit.css';
import './ui/matchup.css';
import './ui/podium.css';
import './ui/result-figures.css';
import './ui/daily/daily.css';
import './ui/game/game.css';
import './ui/co-sheet.css';
import './ui/game/reference-sheets.css';
import './ui/game/options-sheet.css';
import './board.css';

watchErrors(window, errorLog, () => openScreen(app.screens));
void pickBattle();
applyStartSettings();
pinPage();
fitKeyboard();
window.awmMusic = music;
followHistory(historyFollower);

/** Rendering runs at the chosen frame rate; game logic only moves on input, and animations use elapsed time. */
function startFrameLoop(pixi: Application): void {
  const pad = new GamepadInput(
    keyTarget,
    (dx, dy) => (app.screens.editor?.camera ?? app.screens.game?.camera)?.pan(dx, dy),
    (x, y, dt) => app.screens.game?.display.orbitStick(x, y, dt) ?? false,
  );
  let fpsFrames = 0;
  let fpsTime = 0;
  pixi.ticker.add((ticker) => {
    const dt = ticker.deltaMS;
    const { game, editor } = app.screens;
    // Polled on every screen: the menus take the gamepad too.
    pad.poll(performance.now(), dt);
    game?.frame(dt);
    editor?.frame(dt);
    fpsFrames++;
    fpsTime += dt;
    if (fpsTime >= 500) {
      game?.ui.setFps(app.settings.showFps ? (fpsFrames * 1000) / fpsTime : null);
      fpsFrames = 0;
      fpsTime = 0;
    }
  });
}

/** Window, interface or pixel density changed: the canvas and the board's camera follow. */
function followLayout(pixi: Application): void {
  const relayout = () => {
    const dpr = window.devicePixelRatio || 1;
    if (pixi.renderer.resolution !== dpr) pixi.renderer.resolution = dpr;
    pixi.resize();
    app.screens.game?.layout();
    app.screens.editor?.layout();
  };
  new ResizeObserver(relayout).observe(dom.stage);
  new ResizeObserver(relayout).observe(dom.ui);
  window.addEventListener('resize', relayout);
}

async function boot(): Promise<void> {
  const pixi = new Application();
  await pixi.init({
    resizeTo: dom.stage,
    background: '#15171d',
    antialias: false,
    resolution: window.devicePixelRatio || 1,
    autoDensity: true,
    preference: 'webgl',
  });
  app.pixi = pixi;
  dom.stage.appendChild(pixi.canvas);
  pixi.ticker.maxFPS = app.settings.fps;
  attachKeyboard(keyTarget);
  startCloudSaves();
  startRunQueue();
  followNotices();
  startFrameLoop(pixi);
  followLayout(pixi);
  await refreshRoms();
  if (bootScreen(romBoot()) === 'import') {
    showImport();
    return;
  }
  void persistStorage();
  await pickTheme();
  void music.load();
  if (bootScreen(romBoot()) === 'menu') void showHome();
  else await showTitle();
  // The title dresses again with what the new readers found.
  void updateStaleRoms(() => {
    if (app.screens.title) void showTitle();
  }, true);
}

boot().catch((e: unknown) => console.error('the game did not start', e));

if (workerAvailable()) startUpdates(newVersionReady);
