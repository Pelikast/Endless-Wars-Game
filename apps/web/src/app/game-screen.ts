import type { Application } from 'pixi.js';
import type { Action, GameEvent, Unit } from '@awm/engine';
import type { AiRequest } from '../game/ai-worker.js';
import AiWorker from '../game/ai-worker.ts?worker&inline';
import { Controller } from '../game/controller.js';
import { actionMoments, DialogueDirector, endTurnMoment } from '../game/dialogues.js';
import { GuideDirector } from '../game/guide.js';
import { tilesToShow } from '../game/sight.js';
import { startFocus } from '../game/focus.js';
import { DeviceSession } from '../game/device-session.js';
import type { MatchSession } from '../game/match-session.js';
import { Session, type GameSetup } from '../game/session.js';
import type { RankedGame } from '../online/client.js';
import { challengeName } from '../ui/daily/label.js';
import { BoardView } from '../render/board.js';
import { Camera } from '../render/camera.js';
import { unitPictures } from '../render/unit-picture.js';
import { AI_SPEEDS, type SavedGame } from '../settings.js';
import { DialogueBox, portraitSource } from '../ui/dialogue-box.js';
import { GameUI } from '../ui/game/game-ui.js';
import { onlineErrorText } from '../ui/online/text.js';
import { reportSheetHtml, type ReportNews } from '../ui/options-saves.js';
import { optionsSheetHtml } from '../ui/game/options-sheet.js';
import { BoardDisplay } from './board-display.js';
import { app, dom, music } from './context.js';
import { finishMission, followingMission, reportTo } from './mission-end.js';
import { finishMapRun } from './run-queue.js';
import { dismissInvite, inviteFor } from './sign-in-invite.js';
import { MissionClock } from './mission-clock.js';
import { errorLog } from './error-log.js';
import { canSendReport, reportProblem } from './problem-report.js';
import { powerQuote } from './power-show.js';
import { SafeSides } from './safe-sides.js';
import { StepPlayer } from './step-player.js';
import { boardLift, type SheetLift } from './sheet-lift.js';
import { startZoom } from './zoom-button.js';
import { portrait } from './portraits.js';

/** What a game on screen asks of the rest of the app. */
export interface GameScreenHooks {
  /** Leaves the game: back to the editor, the map's online page or the menu. */
  leave(): void;
  /** Play again, Restart: this game anew from its beginning (`startAgain`). */
  again(setup: GameSetup, ranked: RankedGame | null): Promise<void>;
  /** Next mission: the game of the following mission of the series (`followingMission`). */
  next(setup: GameSetup): void;
  /** Leaves the game, which is over, to sign in: both ways out of the sign-in window lead where `leave` does. */
  signIn(): void;
  /** A button of the settings window. */
  setting(el: HTMLElement): void;
  /**
   * Keeps the game as it now stands (null once it is over; `action`: the one just played, absent
   * when nothing was played): on the device and in the cloud, or nowhere (an editor test-play).
   */
  keep(game: SavedGame | null, action?: Action): void;
  /** The screen closed (an online battle stops asking its server). */
  closed?(): void;
}

/** What a game taken up again had kept besides its actions: its dialogue scenes, guidance step and clock. */
export type ResumedGame = Pick<SavedGame, 'scenes' | 'guide' | 'clock' | 'charge'>;

/** A game on screen: engine session, controller, camera, board, interface and inputs. */
export class GameScreen {
  readonly ctrl: Controller;
  readonly camera: Camera;
  /** The screen's notch and rounded corners at the sides, kept clear by the camera. */
  private readonly sides = new SafeSides(dom.stage);
  readonly board: BoardView;
  readonly ui: GameUI;
  /** The board on screen, flat or HD-2D, and the inputs on it. */
  readonly display: BoardDisplay;
  /** Moves the board from under a phone's sheet (the menu, the target's forecast). */
  private readonly lift: SheetLift;
  private unsubscribe: () => void;
  private fitted = false;
  /** Time since the computer's last action. */
  private aiWait = 0;
  /** Request sent to the worker and not answered yet. */
  private aiPending: number | null = null;
  private aiAnswer: { id: number; action: Action } | null = null;
  private worker: Worker | null = null;
  /** Presents each action played: animations, battle screens, shows and sounds. */
  readonly steps: StepPlayer;
  /** Mission dialogue: the scenes due, and the window while one shows. */
  private talk: DialogueDirector;
  private box: DialogueBox | null = null;
  /** AW1 Field Training's guidance, and its step when the last action was played (kept with the game). */
  private guide: GuideDirector;
  private guideStep: number | null = null;
  /** The mission's real-time limit and battle satellite's charge, when it has them. */
  private clock: MissionClock;
  /** Held until the dialogue closes (the End chosen while a scene was due). */
  private afterTalk: (() => void) | null = null;
  /** The last problem report's news, in the options sheet. */
  private reportNews: ReportNews = null;
  private selected: number | null = null;
  /** The broken battle's reason was logged. */
  private brokenNoted = false;
  private tune: () => void = () => {};
  /** The following mission of the series, offered once this one is won. */
  private next: GameSetup | null = null;

  constructor(
    private pixi: Application,
    session: Session | MatchSession | DeviceSession,
    readonly ranked: RankedGame | null,
    private hooks: GameScreenHooks,
    /** When the game began (ms since 1970): the mission record's time. */
    private startedAt: number,
    /** A game taken up again: what it had kept (`SavedGame`). */
    resumed: ResumedGame = {},
  ) {
    this.talk = new DialogueDirector(session.setup.map, () => app.settings.dialogue);
    // The guidance teaches the first army when a person plays it and the dialogue shows.
    const guided = app.settings.dialogue && !session.setup.ai?.[0];
    this.guide = new GuideDirector(guided ? session.setup.map.guide : undefined, (lines) => this.talk.say(lines));
    this.ctrl = new Controller(session, {
      onAction: (events, _trapped, glimpse) => this.acted(events, glimpse),
      onSent: (a) => this.steps.sent(a),
      onRecalled: () => this.steps.recalled(),
      onUndo: () => this.undone(),
      onRequest: (r) => (r === 'quit' ? hooks.leave() : r === 'restart' ? this.restart() : this.ui.openModal(r)),
      // The person reads why (the controller's toast); both are kept for a problem report.
      onError: (msg, computer) => errorLog.record('refused', computer ? `computer: ${msg}` : msg),
      guide: (ask, tile) => this.guide.allow(ask, tile, session.state),
      beforeEndTurn: () => {
        const moment = endTurnMoment(session);
        if (!moment || !this.talk.moment(session.state, moment)) return false;
        this.save(false);
        this.afterTalk = () => this.ctrl.endTurn(true);
        return true;
      },
    });
    this.ctrl.onSound = (use) => music.effect(use);
    const s = session.state;
    this.camera = new Camera(window.devicePixelRatio || 1, s.width, s.height, app.theme.pixelSize ?? 1);
    this.board = new BoardView(app.theme, this.camera, this.ctrl, app.battleKit?.weather);
    pixi.stage.addChild(this.board.root);
    this.ui = new GameUI(dom.ui, this.ctrl, app.theme, {
      settingsHtml: (tab) => optionsSheetHtml(app.settings, tab, reportSheetHtml(canSendReport(), this.reportNews)),
      onSettingsClick: (el) => this.sheetClick(el),
      quit: () => hooks.leave(),
      signIn: () => hooks.signIn(),
      dismissInvite,
      hd2d: () => this.display.hd2d,
      toggleTop: () => this.display.toggleTop(),
      tileRect: (x, y) => this.display.tileRect(x, y),
      // An online battle is not played again from here: its server holds it.
      ...(session instanceof Session ? { replay: () => this.restart() } : {}),
      next: () => {
        if (this.next) hooks.next(this.next);
      },
      unitPicture: unitPictures(pixi.renderer, app.theme),
      coPortrait: (face) => portrait(face, false),
    });
    // The CO's theme on its turns, power themes, the result at the end.
    // An online battle's victory or defeat is the seat's.
    const humans = session instanceof Session ? [...new Set((session.setup.ai ?? []).flatMap((ai, i) => (ai ? [] : [s.players[i]?.team ?? i])))] : [session.viewerTeam()];
    const tune = () => {
      // The result's music waits for its screen, after the last fight and scenes.
      if (!this.box && (this.ctrl.mode.kind !== 'gameOver' || this.ui.endShown)) music.play(music.forGame(session.state, humans, session.rules.choice.base));
    };
    this.tune = tune;
    this.unsubscribe = this.ctrl.subscribe(() => {
      this.ui.render();
      tune();
      this.steps.note(session.state);
      this.noteSelection();
      this.noteBroken();
    });
    tune();
    // The briefing and the first turn's scenes; a game taken up again does not show them twice.
    if (session.log.length) {
      this.talk.resume(session.state, resumed.scenes ?? []);
      this.guide.resume(resumed.guide);
    } else {
      this.talk.moment(session.state, { type: 'start' });
      this.guide.start(session.state);
      this.talk.moment(session.state, { type: 'turn', day: session.state.day, player: session.state.current });
      this.talk.moment(session.state, { type: 'state', day: session.state.day, player: session.state.current, turnStart: true, rules: session.rules, orders: session.orders });
    }
    this.clock = new MissionClock(this.ctrl, resumed, (text) => this.ui.setClock(text), () => this.save(false), (m) => this.talk.moment(this.ctrl.session.state, m));
    this.ui.challenge = ranked?.dailyOn ? challengeName(ranked.dailyOn) : null;
    this.display = new BoardDisplay(pixi, dom.stage, this.board, this.ctrl, this.camera, () => this.ui.render());
    this.steps = new StepPlayer(this.ctrl, this.board, this.camera, this.display);
    this.steps.queueDay();
    this.lift = boardLift(this.camera, this.display, this.ui);
    this.ui.render();
    this.noteBroken();
    this.layout();
  }

  /** An action was played: its presentation, dialogue scenes, the save (and a ranked game sent at the end). */
  private acted(events: GameEvent[], glimpse: readonly Unit[]): void {
    const session = this.ctrl.session;
    this.talk.checkpoint();
    this.steps.present(session.log.at(-1), events, glimpse);
    this.sceneMoments(events);
    for (const e of events) if (e.type === 'turn') this.guide.turn(e.player, session.state);
    this.guideStep = this.guide.step;
    for (const e of events) {
      const quote = e.type === 'power' ? powerQuote(e, session) : null;
      if (quote) this.talk.say([quote]);
    }
    const over = events.some((e) => e.type === 'gameOver');
    this.save(over, session.log.at(-1));
    if (over && this.ranked) void finishMapRun(session.setup, session.log, session.state, this.ranked, reportTo(session));
    const local = session instanceof Session ? session : null;
    if (over && local && this.ranked) void this.invite(local);
    // A won mission is on its way to its leaderboard once ranked: the invitation counts it.
    if (over && local && !this.ranked) void this.rank(local).then(() => this.invite(local));
    if (over && local && !this.ranked) void this.offerNext(local);
  }

  /** The game in progress kept (none once it is over), with the scenes it has shown; `action`: the one just played. */
  private save(over: boolean, action?: Action): void {
    const { setup, log } = this.ctrl.session;
    const ranked = this.ranked;
    const scenes = this.talk.seen();
    const guide = this.guideStep;
    const kept = {
      setup,
      log,
      startedAt: this.startedAt,
      ...(ranked ? { ranked } : {}),
      ...(scenes.length ? { scenes } : {}),
      ...(guide !== null ? { guide } : {}),
      ...this.clock.saved(),
    };
    this.hooks.keep(over ? null : kept, action);
  }

  /**
   * The last action was taken back (`Controller.undo`): the battles, shows and scenes it set
   * going stop, the board draws the game as it was, and the device's save follows. The cloud is
   * not told: it is sent at turn ends, and an action taken back was never one.
   */
  private undone(): void {
    this.steps.reset();
    // An End chosen while a scene was due waited for it: taking the last action back cancels it too.
    this.afterTalk = null;
    // The window stays on a line said before the action (on its page); one the action brought goes.
    const line = this.talk.line;
    this.talk.rollback();
    if (this.box && this.talk.line !== line) this.closeDialogue();
    this.save(false);
  }

  /** A press in the options sheet: a setting, or a problem report to send (`reportSend`) or to save (`reportFile`). */
  private sheetClick(el: HTMLElement): void {
    const { cmd } = el.dataset;
    if (cmd !== 'reportSend' && cmd !== 'reportFile') return this.hooks.setting(el);
    void reportProblem(cmd === 'reportSend' ? 'send' : 'file').then((news) => {
      this.reportNews = news;
      this.ui.render();
    });
  }

  /** Starts this game again from its beginning (Play again on the result screen, Restart in the menu). */
  private restart(): void {
    void this.hooks.again(this.ctrl.session.setup, this.ranked).catch((e: unknown) => {
      const text = onlineErrorText(e);
      if (this.ctrl.over) this.ui.setResult(text);
      else this.ui.notice(text);
    });
  }

  /** A mission's rank and record at its end (stays on this device). */
  private async rank(session: Session): Promise<void> {
    try {
      this.ui.setMission(await finishMission(session, this.startedAt, new Date()));
    } catch (e) {
      // The victory screen stays without its rank; the game itself is over and saved.
      console.error('mission not ranked', e);
    }
  }

  /** Signed out on a game with a leaderboard: the result screen invites to sign in. */
  private async invite(session: Session): Promise<void> {
    try {
      this.ui.setInvite(await inviteFor(session.setup, this.ranked));
    } catch (e) {
      // The result screen goes without the invitation.
      console.error('invitation not shown', e);
    }
  }

  /** Next mission on the result screen, when this mission was won and its series goes on. */
  private async offerNext(session: Session): Promise<void> {
    try {
      this.next = await followingMission(session);
      this.ui.setNext(this.next !== null);
    } catch (e) {
      // The result screen keeps Play again and Back.
      console.error('next mission not read', e);
    }
  }

  /** The dialogue scenes of an action's events (`actionMoments`, and the satellite's charge: `MissionClock.acted`). */
  private sceneMoments(events: GameEvent[]): void {
    const session = this.ctrl.session;
    for (const m of [...actionMoments(session, events), ...this.clock.acted(events)]) this.talk.moment(session.state, m);
  }

  /** A key while the battle screen shows skips it; the dialogue window takes every key but the game menu's, opened over it. */
  battleKey(key: string): boolean {
    if (this.box && this.ctrl.mode.kind !== 'menu') return this.box.key(key);
    return this.steps.skip();
  }

  /** A human player's unit just selected: its type's scenes. */
  /** A battle between devices that fails the checks: the player is told on screen, the reason is for whoever debugs it. */
  private noteBroken(): void {
    const { session } = this.ctrl;
    if (this.brokenNoted || !(session instanceof DeviceSession) || !session.broken) return;
    this.brokenNoted = true;
    console.warn(`Battle ${session.id} cannot go on (log entry ${session.broken.seq}): ${session.broken.reason}`, session.broken.detail ?? '');
  }

  private noteSelection(): void {
    const m = this.ctrl.mode;
    const id = m.kind === 'selected' ? m.unit : null;
    if (id === this.selected) return;
    this.selected = id;
    const s = this.ctrl.session.state;
    const u = id === null ? null : s.units.find((x) => x.id === id);
    // A scene shown on a selection is kept with the game at once: no action may follow before a reload.
    if (u && !this.ctrl.session.setup.ai?.[u.owner] && this.talk.moment(s, { type: 'select', unit: u.type, day: s.day, player: u.owner })) this.save(false);
  }

  /** Shows the dialogue line by line once the board and the battle screen are done. */
  private runDialogue(dt: number): void {
    if (!this.box) {
      if (!this.talk.active || this.steps.showing || this.board.busy) return;
      this.box = new DialogueBox(portraitSource(app.artKits, app.battleKit?.portraits ?? null), {
        next: () => (this.talk.next() ? this.showLine() : this.closeDialogue()),
        skip: () => (this.talk.skip() ? this.showLine() : this.closeDialogue()),
      });
      dom.stage.appendChild(this.box.el);
      this.showLine();
    }
    this.box?.update(dt);
  }

  private showLine(): void {
    const line = this.talk.line;
    if (!line || !this.box) return;
    const at = line.focus ?? line.marks?.[0];
    if (at) {
      // The line's focus with room round it, then its other marks as far as the screen holds them (close up, not all may fit), the focus kept.
      this.display.ensureVisible(at.x, at.y, 3);
      for (const mark of line.marks ?? []) this.display.ensureVisible(mark.x, mark.y);
      this.display.ensureVisible(at.x, at.y);
    }
    this.board.marks = line.marks ?? [];
    const mark = line.marks?.[0];
    if (mark) this.ctrl.cursor = [mark.x, mark.y];
    if (line.song !== undefined) music.play(`${line.songOf ?? 'awds'}:${line.song}`);
    this.box.show(line);
  }

  private closeDialogue(): void {
    this.board.marks = [];
    this.box?.el.remove();
    this.box = null;
    this.tune();
    const then = this.afterTalk;
    this.afterTalk = null;
    then?.();
  }

  /** True while a dialogue scene shows or waits to (the computer waits too). */
  get talking(): boolean {
    return !!this.box || this.talk.active;
  }

  /** Window or interface size changed. */
  layout(): void {
    const { top, bottom } = this.ui.insets();
    this.camera.insetTop = top;
    this.camera.insetBottom = Math.max(bottom, this.lift.height);
    ({ left: this.camera.insetLeft, right: this.camera.insetRight } = this.sides.read());
    dom.stage.style.setProperty('--map-top', `${top}px`);
    dom.stage.style.setProperty('--map-bottom', `${bottom}px`);
    this.camera.resize(dom.stage.clientWidth, dom.stage.clientHeight, window.devicePixelRatio || 1);
    if (!this.fitted) {
      this.camera.show(startZoom(), startFocus(this.ctrl.session.state, this.viewer));
      this.fitted = true;
    }
    this.display.resize();
  }

  /** The army the camera starts on: the player to move, or the first human one while a computer plays. */
  private get viewer(): number {
    const s = this.ctrl.session;
    if (!(s instanceof Session)) return s.seat;
    const human = s.state.players.findIndex((p) => !p.ai);
    return s.isAi() && human >= 0 ? human : s.state.current;
  }

  frame(dt: number): void {
    if (this.ctrl.follow) {
      this.lift.follow(this.ui.sheetHeight, () => {
        // A computer's move: its start first, so the walk is seen whole when the screen holds it.
        const from = this.ctrl.followFrom;
        if (from) this.display.ensureVisible(from[0], from[1]);
        this.display.ensureVisible(this.ctrl.cursor[0], this.ctrl.cursor[1]);
      });
      this.ctrl.follow = false;
      this.ctrl.followFrom = null;
    }
    this.board.frame(dt);
    this.display.frame(dt, !this.steps.onScreen && !this.box && !this.ui.boardCovered);
    this.ui.placePanel();
    this.lift.step(this.ui.sheetHeight, this.ctrl.version, () => tilesToShow(this.ctrl));
    this.steps.frame(dt);
    this.runDialogue(dt);
    this.clock.frame(dt, this.talking);
    if (this.ctrl.mode.kind === 'gameOver' && !this.ui.endShown && !this.steps.showing && !this.board.busy && !this.talking) {
      this.ui.showEnd();
      this.tune();
    }
    if (this.ctrl.mode.kind === 'remote' && !this.steps.showing && !this.talking) this.watchRemote(dt);
    if (this.ctrl.mode.kind === 'ai' && !this.steps.showing && !this.talking) {
      this.aiWait += dt;
      this.think();
      const pause = AI_SPEEDS[app.settings.aiSpeed];
      // Play once the answer is in, the last move has been shown, and the chosen pause has passed.
      const answer = this.aiAnswer;
      if (answer && answer.id === this.ctrl.session.log.length && (pause === 0 || !this.board.busy) && this.aiWait >= pause) {
        this.aiWait = 0;
        this.aiAnswer = null;
        this.ctrl.aiStep(answer.action);
      }
    }
  }

  /** An online battle's other seats: their steps are presented at the computer's pace (the same setting). */
  private watchRemote(dt: number): void {
    this.aiWait += dt;
    const pause = AI_SPEEDS[app.settings.aiSpeed];
    if ((pause === 0 || !this.board.busy) && this.aiWait >= pause) {
      this.aiWait = 0;
      this.ctrl.remoteStep();
    }
  }

  /** Asks the worker for the computer's next action (one request per position). */
  private think(): void {
    const id = this.ctrl.session.log.length;
    if (this.aiPending === id || this.aiAnswer?.id === id) return;
    const session = this.ctrl.session;
    const req: AiRequest = { id, choice: session.rules.choice, state: session.state, level: session.aiLevel() };
    try {
      this.worker ??= new AiWorker();
      this.worker.onmessage = (e: MessageEvent<{ id: number; action: Action }>) => {
        if (e.data.id === this.aiPending) this.aiPending = null;
        this.aiAnswer = e.data;
      };
      this.aiPending = id;
      this.worker.postMessage(req);
    } catch {
      // No worker (very old browser): think on the main thread.
      this.aiPending = null;
      this.ctrl.aiStep();
    }
  }

  destroy(): void {
    this.hooks.closed?.();
    this.clock.destroy();
    this.steps.destroy();
    this.box?.el.remove();
    this.worker?.terminate();
    this.display.destroy();
    this.sides.destroy();
    this.unsubscribe();
    this.ui.destroy();
    this.pixi.stage.removeChild(this.board.root);
    this.board.root.destroy({ children: true });
  }
}
