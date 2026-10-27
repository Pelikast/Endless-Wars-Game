import { Application } from 'pixi.js';
import { Controller } from './game/controller.js';
import { Session, type GameSetup } from './game/session.js';
import { setLanguage } from './i18n/index.js';
import { GamepadInput } from './input/gamepad.js';
import { attachKeyboard, type KeyTarget } from './input/keyboard.js';
import { attachPointer } from './input/pointer.js';
import { BoardView } from './render/board.js';
import { Camera } from './render/camera.js';
import { placeholderTheme } from './render/theme.js';
import { AI_SPEEDS, loadGame, loadSettings, saveGame, saveSettings, type Settings } from './settings.js';
import { GameUI } from './ui/game-ui.js';
import { HomeScreen } from './ui/home.js';
import { applySettingsClick, settingsHtml } from './ui/settings-ui.js';
import './style.css';

const theme = placeholderTheme;
let settings: Settings = loadSettings();
setLanguage(settings.lang);

const stage = document.getElementById('stage')!;
const uiRoot = document.getElementById('ui')!;
const homeRoot = document.getElementById('home')!;

/** A game on screen: engine session, controller, camera, board, interface and inputs. */
class GameScreen {
  readonly ctrl: Controller;
  readonly camera: Camera;
  readonly board: BoardView;
  readonly ui: GameUI;
  private detachPointer: () => void;
  private unsubscribe: () => void;
  private fitted = false;
  /** Time since the computer's last action. */
  private aiWait = 0;

  constructor(
    private app: Application,
    session: Session,
  ) {
    this.ctrl = new Controller(session, {
      onAction: (events) => {
        this.board.onEvents(events);
        const over = events.some((e) => e.type === 'gameOver');
        saveGame(over ? null : { setup: session.setup, log: session.log });
      },
      onRequest: (r) => (r === 'quit' ? showHome() : this.ui.openModal(r)),
      onError: (msg) => console.warn('action refused:', msg),
    });
    const s = session.state;
    this.camera = new Camera(window.devicePixelRatio || 1, s.width, s.height);
    this.board = new BoardView(theme, this.camera, this.ctrl);
    app.stage.addChild(this.board.root);
    this.ui = new GameUI(uiRoot, this.ctrl, theme, {
      settingsHtml: () => settingsHtml(settings),
      onSettingsClick: (el) => changeSettings(el),
      quit: () => showHome(),
      replay: () => startGame({ ...session.setup, seed: (Math.random() * 2 ** 31) | 0 }),
    });
    this.unsubscribe = this.ctrl.subscribe(() => this.ui.render());
    this.detachPointer = attachPointer(app.canvas, this.camera, this.ctrl);
    this.ui.render();
    this.layout();
  }

  /** Window or interface size changed. */
  layout(): void {
    const { top, bottom } = this.ui.insets();
    this.camera.insetTop = top;
    this.camera.insetBottom = bottom;
    this.camera.resize(stage.clientWidth, stage.clientHeight, window.devicePixelRatio || 1);
    if (!this.fitted) {
      this.camera.fit();
      this.fitted = true;
    }
  }

  frame(dt: number): void {
    if (this.ctrl.follow) {
      this.camera.ensureVisible(this.ctrl.cursor[0], this.ctrl.cursor[1]);
      this.ctrl.follow = false;
    }
    this.board.frame(dt);
    if (this.ctrl.mode.kind === 'ai') {
      this.aiWait += dt;
      const pause = AI_SPEEDS[settings.aiSpeed];
      // Play once the last move has been shown, and the chosen pause has passed.
      if ((pause === 0 || !this.board.busy) && this.aiWait >= pause) {
        this.aiWait = 0;
        this.ctrl.aiStep();
      }
    }
  }

  destroy(): void {
    this.detachPointer();
    this.unsubscribe();
    this.ui.destroy();
    this.app.stage.removeChild(this.board.root);
    this.board.root.destroy({ children: true });
  }
}

let app: Application;
let game: GameScreen | null = null;
let home: HomeScreen | null = null;

function changeSettings(el: HTMLElement): void {
  const next = applySettingsClick(settings, el);
  if (!next) return;
  settings = next;
  saveSettings(settings);
  setLanguage(settings.lang);
  app.ticker.maxFPS = settings.fps;
  if (!settings.showFps) game?.ui.setFps(null);
}

function showHome(): void {
  game?.destroy();
  game = null;
  stage.hidden = true;
  homeRoot.hidden = false;
  home?.destroy();
  home = new HomeScreen(homeRoot, theme, {
    start: startGame,
    resume: () => {
      const saved = loadGame();
      if (saved) openSession(Session.replay(saved.setup, saved.log));
    },
    hasSave: () => loadGame() !== null,
    settingsHtml: () => settingsHtml(settings),
    onSettingsClick: changeSettings,
  });
  home.render();
}

function startGame(setup: GameSetup): void {
  const session = new Session(setup);
  saveGame({ setup, log: [] });
  openSession(session);
}

function openSession(session: Session): void {
  home?.destroy();
  home = null;
  game?.destroy();
  homeRoot.hidden = true;
  stage.hidden = false;
  game = new GameScreen(app, session);
  // Expose the game for automated browser tests.
  (window as unknown as { awm: unknown }).awm = game;
}

const keyTarget: KeyTarget = {
  get ctrl() {
    return game!.ctrl;
  },
  modalKey: (key) => (home ? home.key(key) : !game || game.ui.modalKey(key)),
  zoom: (f) => game && game.camera.zoomAt(f, game.camera.viewW / 2, game.camera.viewH / 2),
  menu: () => game?.ctrl.openMainMenu(),
};

async function boot(): Promise<void> {
  app = new Application();
  await app.init({
    resizeTo: stage,
    background: '#15171d',
    antialias: false,
    resolution: window.devicePixelRatio || 1,
    autoDensity: true,
    preference: 'webgl',
  });
  stage.appendChild(app.canvas);
  app.ticker.maxFPS = settings.fps;
  attachKeyboard(keyTarget);
  const pad = new GamepadInput(keyTarget, (dx, dy) => game?.camera.pan(dx, dy));
  let fpsFrames = 0;
  let fpsTime = 0;
  // Rendering runs at the chosen frame rate; game logic only moves on input,
  // and animations use elapsed time, so neither depends on the frame rate.
  app.ticker.add((ticker) => {
    const dt = ticker.deltaMS;
    pad.poll(performance.now(), dt);
    game?.frame(dt);
    fpsFrames++;
    fpsTime += dt;
    if (fpsTime >= 500) {
      game?.ui.setFps(settings.showFps ? (fpsFrames * 1000) / fpsTime : null);
      fpsFrames = 0;
      fpsTime = 0;
    }
  });
  const relayout = () => {
    const dpr = window.devicePixelRatio || 1;
    if (app.renderer.resolution !== dpr) app.renderer.resolution = dpr;
    app.resize();
    game?.layout();
  };
  new ResizeObserver(relayout).observe(stage);
  new ResizeObserver(relayout).observe(uiRoot);
  window.addEventListener('resize', relayout);
  showHome();
}

void boot();

if (import.meta.env.PROD && 'serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
