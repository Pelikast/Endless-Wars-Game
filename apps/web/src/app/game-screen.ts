import type { Application } from 'pixi.js';
import type { Action, GameEvent, TileState, Unit, UnitTypeId, Weather } from '@awm/engine';
import type { BattleKit } from '@awm/rom';
import type { AiRequest } from '../game/ai-worker.js';
import AiWorker from '../game/ai-worker.ts?worker&inline';
import { Controller } from '../game/controller.js';
import { DialogueDirector, endTurnMoment } from '../game/dialogues.js';
import { GuideDirector } from '../game/guide.js';
import { unitLabels } from '../game/service.js';
import { mapShots } from '../game/shots.js';
import { tilesToShow } from '../game/sight.js';
import { drops } from '../game/unloads.js';
import { startFocus } from '../game/focus.js';
import type { GameSetup, Session } from '../game/session.js';
import { t } from '../i18n/index.js';
import { online, type RankedGame } from '../online/client.js';
import { BattleScene, type BattleSpec } from '../render/battle-scene.js';
import { battleSpecOf } from '../render/battle/spec.js';
import { BoardView } from '../render/board.js';
import { Camera } from '../render/camera.js';
import { unitPictures } from '../render/unit-picture.js';
import { AI_SPEEDS, type SavedGame } from '../settings.js';
import { DialogueBox, portraitSource } from '../ui/dialogue-box.js';
import { GameUI } from '../ui/game/game-ui.js';
import { onlineErrorText } from '../ui/online/text.js';
import { reportSheetHtml, type ReportNews } from '../ui/options-saves.js';
import { optionsSheetHtml } from '../ui/options-ui.js';
import { BoardDisplay } from './board-display.js';
import { app, dom, music } from './context.js';
import { finishMission, followingMission } from './mission-end.js';
import { captureShow } from './capture-show.js';
import { dayShow } from './day-show.js';
import { errorLog } from './error-log.js';
import { canSendReport, reportProblem } from './problem-report.js';
import { FadedShow } from './fade-show.js';
import { playBlasts } from './map-blasts.js';
import { playLabels } from './map-labels.js';
import { playShots } from './map-shots.js';
import { powerQuote, powerShow } from './power-show.js';
import { SafeSides } from './safe-sides.js';
import { boardLift, type SheetLift } from './sheet-lift.js';
import type { Show } from './show.js';
import { startZoom } from './zoom-button.js';

/** What a game on screen asks of the rest of the app. */
export interface GameScreenHooks {
  /** Leaves the game: back to the editor, the map's online page or the menu. */
  leave(): void;
  /** Play again, Restart: this game anew from its beginning (`startAgain`). */
  again(setup: GameSetup, ranked: RankedGame | null): Promise<void>;
  /** Next mission: the game of the following mission of the series (`followingMission`). */
  next(setup: GameSetup): void;
  /** A button of the settings window. */
  setting(el: HTMLElement): void;
  /**
   * Keeps the game as it now stands (null once it is over; `action`: the one just played, absent
   * when nothing was played): on the device and in the cloud, or nowhere (an editor test-play).
   */
  keep(game: SavedGame | null, action?: Action): void;
}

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
  /** Battles waiting for the board to finish moving, with the units they show. */
  private battles: { spec: BattleSpec; units: number[] }[] = [];
  /** Power cut-ins and captures to show after the battles, made when their turn comes. */
  private shows: (() => Show | null)[] = [];
  private scene: Show | null = null;
  /** Mission dialogue: the scenes due, and the window while one shows. */
  private talk: DialogueDirector;
  private box: DialogueBox | null = null;
  /** AW1 Field Training's guidance, and its step when the last action was played (kept with the game). */
  private guide: GuideDirector;
  private guideStep: number | null = null;
  /** Held until the dialogue closes (the End chosen while a scene was due). */
  private afterTalk: (() => void) | null = null;
  /** The last problem report's news, in the options sheet. */
  private reportNews: ReportNews = null;
  private selected: number | null = null;
  private tune: () => void = () => {};
  /** Units before each action: a destroyed unit's sound needs its type, the battle screen its HP and weapon. */
  private unitTypes = new Map<number, UnitTypeId>();
  private before = new Map<number, Unit>();
  /** The weather before each action: a change plays its sound (`WeatherTask_PlaySound`). */
  private weatherBefore: Weather = 'clear';
  /** The tiles before each action: a capture shows the points and owner it started from. */
  private tilesBefore: TileState[] = [];
  /** The following mission of the series, offered once this one is won. */
  private next: GameSetup | null = null;

  constructor(
    private pixi: Application,
    session: Session,
    readonly ranked: RankedGame | null,
    private hooks: GameScreenHooks,
    /** When the game began (ms since 1970): the mission record's time. */
    private startedAt: number,
    /** A game taken up again: the dialogue scenes it had shown (`SavedGame.scenes`) and its guidance step (`SavedGame.guide`). */
    seen: readonly number[] = [],
    guideAt?: number,
  ) {
    this.noteUnits(session);
    this.talk = new DialogueDirector(session.setup.map, () => app.settings.dialogue);
    // The guidance teaches the first army when a person plays it and the dialogue shows.
    const guided = app.settings.dialogue && !session.setup.ai?.[0];
    this.guide = new GuideDirector(guided ? session.setup.map.guide : undefined, (lines) => this.talk.say(lines));
    this.ctrl = new Controller(session, {
      onAction: (events) => this.acted(events),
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
      settingsHtml: () => optionsSheetHtml(app.settings, reportSheetHtml(canSendReport(), this.reportNews)),
      onSettingsClick: (el) => this.sheetClick(el),
      quit: () => hooks.leave(),
      hd2d: () => this.display.hd2d,
      toggleTop: () => this.display.toggleTop(),
      tileRect: (x, y) => this.display.tileRect(x, y),
      replay: () => this.restart(),
      next: () => {
        if (this.next) hooks.next(this.next);
      },
      unitPicture: unitPictures(pixi.renderer, app.theme),
    });
    // The CO's theme on its turns, power themes, the result at the end.
    const humans = [...new Set((session.setup.ai ?? []).flatMap((ai, i) => (ai ? [] : [s.players[i]?.team ?? i])))];
    const tune = () => {
      // The result's music waits for its screen, after the last fight and scenes.
      if (!this.box && (this.ctrl.mode.kind !== 'gameOver' || this.ui.endShown)) music.play(music.forGame(session.state, humans, session.rules.choice.base));
    };
    this.tune = tune;
    this.unsubscribe = this.ctrl.subscribe(() => {
      this.ui.render();
      tune();
      this.noteUnits(session);
      this.noteSelection();
    });
    tune();
    // The briefing and the first turn's scenes; a game taken up again does not show them twice.
    if (session.log.length) {
      this.talk.resume(session.state, seen);
      this.guide.resume(guideAt);
    } else {
      this.talk.moment(session.state, { type: 'start' });
      this.guide.start(session.state);
      this.talk.moment(session.state, { type: 'turn', day: session.state.day, player: session.state.current });
      this.talk.moment(session.state, { type: 'state', day: session.state.day, player: session.state.current, turnStart: true, rules: session.rules });
    }
    this.queueDay();
    this.display = new BoardDisplay(pixi, dom.stage, this.board, this.ctrl, this.camera, () => this.ui.render());
    this.lift = boardLift(this.camera, this.display, this.ui);
    this.ui.render();
    this.layout();
  }

  private noteUnits(session: Session): void {
    this.weatherBefore = session.state.weather;
    this.unitTypes.clear();
    this.before.clear();
    for (const u of session.state.units) {
      this.unitTypes.set(u.id, u.type);
      this.before.set(u.id, { ...u });
    }
    this.tilesBefore = session.state.tiles.map((t) => ({ ...t }));
  }

  /** An action was played: board, dialogue scenes, battle screens, sounds, the save (and a ranked game sent at the end). */
  private acted(events: GameEvent[]): void {
    const session = this.ctrl.session;
    this.talk.checkpoint();
    const before = new Map(this.before);
    const shown = this.queueBattles(events, before);
    this.board.onEvents(events, before, shown);
    this.sceneMoments(events);
    for (const e of events) if (e.type === 'turn') this.guide.turn(e.player, session.state);
    this.guideStep = this.guide.step;
    for (const d of drops(events, session.state, before)) this.board.dropOff(d.unit, d.path, d.wait);
    const tiles = this.tilesBefore;
    for (const e of events) {
      if (e.type === 'turn') this.queueDay();
      if (e.type === 'power') {
        this.shows.push(() => powerShow(e, session, before, this.board, this.camera, (use) => music.effect(use)));
        const quote = powerQuote(e, session);
        if (quote) this.talk.say([quote]);
      }
      if (e.type !== 'capturing' && e.type !== 'captured') continue;
      const tile = tiles[e.y * session.state.width + e.x];
      if (tile) this.shows.push(() => captureShow(e, session, tile, this.camera, (use) => music.effect(use)));
    }
    const action = session.log.at(-1);
    // A Black Bomb going off shows its blast, not the explosion of a destroyed unit.
    if (action?.type === 'move' && action.then.type === 'explode') shown.add(action.unit);
    playBlasts(this.board, session, events, before, tiles, shown);
    // After the battles and the day banner: the board's effects hold the next show back while they play.
    const shots = mapShots(action, events, session.state, before, session.view());
    if (shots.length) {
      this.shows.push(() => {
        playShots(this.board, this.camera, shots, (use) => music.effect(use));
        return null;
      });
    }
    if (session.state.weather !== this.weatherBefore) music.effect(`weather:${session.state.weather}`);
    const labels = unitLabels(events, session.state, before, session.view());
    if (labels.length)
      this.shows.push(() => {
        playLabels(this.board, this.camera, labels, (use) => music.effect(use));
        return null;
      });
    // The battle screen plays the shots and explosions of the battles it shows.
    const quiet = events.filter((e) => !(shown.has(e.type === 'battle' ? e.attacker : -1) || (e.type === 'destroyed' && shown.has(e.unit))));
    music.effectsFor(quiet, session.rules, this.unitTypes);
    const over = events.some((e) => e.type === 'gameOver');
    this.save(over, session.log.at(-1));
    if (over && this.ranked) void this.submit(this.ranked);
    if (over && !this.ranked) void this.rank();
    if (over && !this.ranked) void this.offerNext();
  }

  /** The game in progress kept (none once it is over), with the scenes it has shown; `action`: the one just played. */
  private save(over: boolean, action?: Action): void {
    const { setup, log } = this.ctrl.session;
    const ranked = this.ranked;
    const scenes = this.talk.seen();
    const guide = this.guideStep;
    const kept = { setup, log, startedAt: this.startedAt, ...(ranked ? { ranked } : {}), ...(scenes.length ? { scenes } : {}), ...(guide !== null ? { guide } : {}) };
    this.hooks.keep(over ? null : kept, action);
  }

  /**
   * The last action was taken back (`Controller.undo`): the battles, shows and scenes it set
   * going stop, the board draws the game as it was, and the device's save follows. The cloud is
   * not told: it is sent at turn ends, and an action taken back was never one.
   */
  private undone(): void {
    this.scene?.el.remove();
    this.scene = null;
    this.battles = [];
    this.shows = [];
    this.board.reset();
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

  /**
   * The day banner of the turn that starts (`DayBanner_*`: every player's turn), made when its
   * turn comes so it shows the new day. Not between two humans sharing the device (their own
   * screen says the day), nor for the computer when it plays without pause.
   */
  private queueDay(): void {
    this.shows.push(() => {
      const kind = this.ctrl.mode.kind;
      if (kind === 'turnStart' || kind === 'gameOver' || (kind === 'ai' && AI_SPEEDS[app.settings.aiSpeed] === 0)) return null;
      return dayShow(this.ctrl.session);
    });
  }

  /** A mission's rank and record at its end (stays on this device). */
  private async rank(): Promise<void> {
    try {
      this.ui.setMission(await finishMission(this.ctrl.session, this.startedAt, new Date()));
    } catch (e) {
      // The victory screen stays without its rank; the game itself is over and saved.
      console.error('mission not ranked', e);
    }
  }

  /** Next mission on the result screen, when this mission was won and its series goes on. */
  private async offerNext(): Promise<void> {
    try {
      this.next = await followingMission(this.ctrl.session);
      this.ui.setNext(this.next !== null);
    } catch (e) {
      // The result screen keeps Play again and Back.
      console.error('next mission not read', e);
    }
  }

  /** The dialogue moments of an action's events (a person's own actions only, beyond turns and the end). */
  private sceneMoments(events: GameEvent[]): void {
    const session = this.ctrl.session;
    for (const e of events) {
      if (e.type === 'turn') {
        this.talk.moment(session.state, { type: 'turn', day: e.day, player: e.player });
        this.talk.moment(session.state, { type: 'state', day: e.day, player: e.player, turnStart: true, rules: session.rules });
      }
      if (e.type === 'gameOver') this.talk.moment(session.state, { type: 'end', winnerTeam: e.winnerTeam });
      // A person's own actions (the computer's play no scene).
      const s = session.state;
      if (session.setup.ai?.[s.current]) continue;
      if (e.type === 'capturing' || e.type === 'captured') this.talk.moment(s, { type: 'capture', day: s.day, player: s.current });
      if (e.type === 'built') {
        const u = s.units.find((x) => x.id === e.unit);
        if (u) this.talk.moment(s, { type: 'build', unit: u.type, day: s.day, player: u.owner });
      }
    }
    const s = session.state;
    if (!events.some((e) => e.type === 'gameOver') && !session.setup.ai?.[s.current] && !events.some((e) => e.type === 'turn')) {
      this.talk.moment(s, { type: 'state', day: s.day, player: s.current, turnStart: false, rules: session.rules });
    }
  }

  /** Battles of an action to show on the battle screen; returns the units they involve. */
  private queueBattles(events: GameEvent[], before: Map<number, Unit>): Set<number> {
    const shown = new Set<number>();
    const kit = app.battleKit;
    if (!kit || !app.settings.battle) return shown;
    const { state: s, rules } = this.ctrl.session;
    for (const e of events) {
      if (e.type !== 'battle') continue;
      const atk = before.get(e.attacker);
      const def = before.get(e.defender);
      if (!atk || !def) continue;
      // The attacker fires from where it moved to.
      const moved = events.find((m): m is Extract<GameEvent, { type: 'moved' }> => m.type === 'moved' && m.unit === e.attacker);
      const [ax, ay] = moved?.path.at(-1) ?? [atk.x, atk.y];
      // In fog, only fights the player can see (one of the two units in sight or theirs).
      const { team, vis } = this.ctrl.session.view();
      const seen = (u: Unit, x: number, y: number) => s.players[u.owner]?.team === team || !!vis[y * s.width + x];
      if (!seen(atk, ax, ay) && !seen(def, def.x, def.y)) continue;
      const spec = battleSpecOf(s, rules, this.ctrl.session.setup.map.landscape, e, atk, def, [ax, ay]);
      if (!BattleScene.canShow(kit, spec)) continue;
      this.battles.push({ spec, units: [e.attacker, e.defender] });
      this.board.keepDrawn(atk, [ax, ay]);
      this.board.keepDrawn(def, [def.x, def.y]);
      // Rendered while the board finishes the move, so the first shots are on time.
      for (const sd of spec.sides) {
        const snd = kit.units[sd.type]?.sounds;
        if (!snd) continue;
        for (const id of [snd.move, ...snd.fire, snd.hit, snd.hitLight, snd.destroyed]) if (id !== undefined) void music.prepare(id);
      }
      shown.add(e.attacker);
      shown.add(e.defender);
    }
    return shown;
  }

  /** Starts the next battle screen or power cut-in once the board has stopped moving; plays the one on screen. */
  private runShows(dt: number): void {
    if (!this.scene && !this.board.busy) {
      const kit = app.battleKit;
      const battle = kit ? this.battles.shift() : undefined;
      // The fighters' hit points and losses show on the map while the screen is black, before it comes back.
      this.scene = kit && battle ? new FadedShow(this.battleShow(kit, battle.spec), () => this.board.release(battle.units)) : (this.shows.shift()?.() ?? null);
      this.scene?.el.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        this.scene?.skip();
      });
      if (this.scene) dom.stage.appendChild(this.scene.el);
    }
    if (!this.scene) return;
    this.scene.update(dt);
    if (this.scene.done) {
      this.scene.el.remove();
      this.scene.ended?.();
      this.scene = null;
    }
  }

  /** A fight's battle screen: the HD-2D one on the HD-2D board, else Dual Strike's. */
  private battleShow(kit: BattleKit, spec: BattleSpec): Show {
    const sound = (seq: number) => music.effectSeq(seq, true);
    return this.display.battle(kit, spec, sound) ?? new BattleScene(kit, spec, sound);
  }

  /** A key while the battle screen shows skips it; the dialogue window takes every key but the game menu's, opened over it. */
  battleKey(key: string): boolean {
    if (this.box && this.ctrl.mode.kind !== 'menu') return this.box.key(key);
    if (!this.scene) return false;
    this.scene.skip();
    return true;
  }

  /** A human player's unit just selected: its type's scenes. */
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
      if (!this.talk.active || this.scene || this.battles.length || this.shows.length || this.board.busy) return;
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

  /** Sends the finished ranked game; the server replays it before ranking it. */
  private async submit(r: RankedGame): Promise<void> {
    const s = this.ctrl.session;
    this.ui.setResult(t('online.submitting'));
    try {
      const res = await online().submitRun({
        runId: r.ticket.runId,
        cos: s.setup.cos,
        ...(s.setup.tagCos ? { tagCos: s.setup.tagCos } : {}),
        actions: s.log,
        timeMs: Date.now() - r.startedAt,
      }, (done, total) => this.ui.setResult(t('online.checking', { pct: Math.floor((100 * done) / total) })));
      if (res.ok) this.ui.setResult(res.rank ? t('online.ranked_ok', { rank: res.rank }) : t('online.checked'));
      else this.ui.setResult(res.reason === 'pending' ? t('online.pending') : t('online.rejected', { why: res.reason }));
    } catch (e) {
      this.ui.setResult(onlineErrorText(e));
    }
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
    this.display.frame(dt, !this.scene && !this.box && !this.ui.boardCovered);
    this.ui.placePanel();
    this.lift.step(this.ui.sheetHeight, this.ctrl.version, () => tilesToShow(this.ctrl));
    this.runShows(dt);
    this.runDialogue(dt);
    if (this.ctrl.mode.kind === 'gameOver' && !this.ui.endShown && !this.scene && !this.battles.length && !this.shows.length && !this.board.busy && !this.talking) {
      this.ui.showEnd();
      this.tune();
    }
    if (this.ctrl.mode.kind === 'ai' && !this.scene && !this.battles.length && !this.shows.length && !this.talking) {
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
    this.scene?.el.remove();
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
