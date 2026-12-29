import { ActionError, canUsePower, canUseTagPower, unitById, type Action, type GameEvent, type PowerState, type Then, type Unit } from '@awm/engine';
import { nextAiAction, type Tile } from '@awm/ai';
import { homeTile } from './cursor.js';
import { followed } from './focus.js';
import { DeviceSession } from './device-session.js';
import { MatchSession } from './match-session.js';
import { isOnlineBattle, matchRefusalKey, type OnlineBattle, type PlayedStep } from './online-battle.js';
import type { GuideAsk } from './guide.js';
import { isBrowsing, type Mode, type Pending } from './modes.js';
import { refusalFallback, refusalKey } from './refusals.js';
import type { Session } from './session.js';

/** Requests the controller cannot serve itself: screens owned by the UI. */
export type UiRequest = 'rules' | 'settings' | 'cos' | 'quit' | 'restart';

export interface ControllerHooks {
  /** An action was played: its events, whether a fog trap stopped it, and the units a battle's step shows only passing by (`PlayedStep.glimpse`). */
  onAction?: (events: GameEvent[], trapped: boolean, glimpse: readonly Unit[]) => void;
  /** A person's order went to the battle's server (`pending`): its move may start before the answer. */
  onSent?: (a: Action) => void;
  /** The battle's server refused the order sent (or could not be reached): what its sending set going stops. */
  onRecalled?: () => void;
  /** The last action was taken back (`undo`): what it set going on screen stops. */
  onUndo?: () => void;
  onRequest?: (r: UiRequest) => void;
  /** The engine refused an action (`ActionError`): the person's (a line is shown) or the computer's (it played a stand-in). */
  onError?: (message: string, computer: boolean) => void;
  /**
   * A person chose End: true holds the turn (a dialogue scene shows first), and the screen calls
   * `endTurn(true)` once it is over.
   */
  beforeEndTurn?: () => boolean;
  /** The mission's guidance (AW1 Field Training, guide.ts): false refuses a person's input on `tile`. */
  guide?: (ask: GuideAsk, tile: Tile) => boolean;
}

/**
 * The flow of a game's turns, under its inputs (`Controller`): the mode the turn is in, the actions
 * played (by a person through the inputs, or by the computer at the screen's pace), the turn ends,
 * powers and undo, and what the screen is told of each.
 */
export abstract class TurnFlow {
  mode: Mode = { kind: 'turnStart' };
  cursor: Tile = [0, 0];
  /** Tile whose info sheet is open. */
  info: Tile | null = null;
  /** Message key shown briefly (hints.trapped...). */
  toast: string | null = null;
  /** Player the toast names, when not the current one (reinforcements). */
  toastPlayer: number | null = null;
  /** Set when the cursor moved by keys or gamepad: the camera should follow it. */
  follow = false;
  /** Where the computer's move the cursor follows started: the camera keeps it in view too when both fit. */
  followFrom: Tile | null = null;
  /** The game ended (a draw leaves the engine's winnerTeam at null). */
  over = false;
  /** Bumped on every change, so views can skip redundant work. */
  version = 0;
  private listeners = new Set<() => void>();

  constructor(
    readonly session: Session | MatchSession | DeviceSession,
    protected hooks: ControllerHooks = {},
  ) {
    this.cursor = homeTile(this.s);
    if (session.state.winnerTeam !== null) this.mode = { kind: 'gameOver' };
    else this.beginTurn();
  }

  /**
   * Start of a turn: the computer plays at once; between two humans sharing
   * the device, the "day N" screen hides the board (the game screen shows the
   * day banner otherwise). In a battle, the other seats' turns are presented as their steps come.
   */
  private beginTurn(): void {
    if (this.session.isAi()) {
      this.mode = { kind: 'ai' };
    } else if (isOnlineBattle(this.session) && !this.session.mine()) {
      this.mode = { kind: 'remote' };
    } else if (this.session.humans() > 1) {
      this.mode = { kind: 'turnStart' };
    } else {
      this.mode = { kind: 'idle' };
      this.cursor = homeTile(this.s);
      this.follow = true;
    }
  }

  /**
   * Plays the computer's next action (the screen calls this at the chosen
   * pace, with the action its worker computed; tests let it compute here).
   */
  aiStep(action?: Action): void {
    if (this.mode.kind !== 'ai') return;
    const a = action ?? nextAiAction(this.s, this.rules, this.session.aiLevel());
    if (a.type === 'endTurn') {
      // The computer's own order: it may carry what its turn's last decision learnt (engine gbaai.ts), which a replay checks.
      this.endTurn(false, a);
      return;
    }
    const played = this.run(a) ? a : this.aiStandIn(a);
    if (!played) return;
    if ((this.mode as Mode).kind === 'idle') this.mode = { kind: 'ai' };
    this.followAi(played);
    this.changed();
  }

  /**
   * After the engine refused the computer's action (computed again from the same position, it would
   * be refused forever): its unit waits where it stands, else the turn ends (null).
   */
  private aiStandIn(refused: Action): Action | null {
    const fallback = refusalFallback(refused);
    if (fallback && this.run(fallback)) return fallback;
    this.endTurn(true);
    return null;
  }

  /** The cursor, and the camera, go where the computer just moved or built. */
  private followAi(a: Action): void {
    if (a.type === 'move' || a.type === 'build') {
      const seen = followed(this.s, this.session.view().vis, a);
      if (seen) {
        this.cursor = seen.at;
        this.followFrom = seen.from;
        this.follow = true;
      }
    }
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Interface sound effects (`ui:cursor`, `ui:confirm`...), played by the view. */
  onSound: ((use: string) => void) | null = null;
  protected soundKind: Mode['kind'] = 'turnStart';

  protected changed(): void {
    const kind = this.mode.kind;
    if (kind !== this.soundKind) {
      if (kind === 'selected' || kind === 'range') this.onSound?.('ui:confirm');
      else if (kind === 'menu') this.onSound?.('ui:open');
      this.soundKind = kind;
    }
    this.version++;
    for (const fn of this.listeners) fn();
  }

  protected get s() {
    return this.session.state;
  }

  protected get rules() {
    return this.session.rules;
  }

  /** Nothing selected nor open (the inputs open the menu on cancel). */
  get idle(): boolean {
    return this.mode.kind === 'idle';
  }

  /**
   * Takes back the last action (`Session.undo`): nothing is selected, and the cursor goes to
   * where the action began (the unit that moved, the base that deployed).
   */
  undo(): void {
    if (this.session.undoBlock() || !this.allow('undo', this.cursor)) return;
    const s = this.session;
    if (s instanceof MatchSession) {
      const a = s.log.at(-1);
      this.mode = { kind: 'pending' };
      this.inFlight = s.takeBack().then(
        () => {
          this.inFlight = null;
          if (a) this.undone(a);
        },
        (e: unknown) => this.refused(s, e),
      );
      this.changed();
      return;
    }
    this.undone(s.undo());
  }

  private undone(a: Action): void {
    this.mode = { kind: 'idle' };
    this.info = null;
    this.toast = null;
    const u = a.type === 'move' ? unitById(this.s, a.unit) : undefined;
    const at: Tile | null = u ? [u.x, u.y] : a.type === 'build' ? [a.x, a.y] : null;
    if (at) {
      this.cursor = at;
      this.follow = true;
    }
    this.hooks.onUndo?.();
    this.changed();
  }

  canPower(which: Exclude<PowerState, 'none'>): boolean {
    return canUsePower(this.s, this.rules, this.s.current, which);
  }

  canTagPower(): boolean {
    return canUseTagPower(this.s, this.rules, this.s.current);
  }

  /** `order`: the computer's own End turn. */
  endTurn(confirmed = false, order: Action = { type: 'endTurn' }): void {
    const held = !confirmed && this.mode.kind !== 'ai' && (!this.allow('end', this.cursor) || this.hooks.beforeEndTurn?.());
    if (held) {
      this.changed();
      return;
    }
    this.run(order);
    if (this.mode.kind !== 'gameOver' && this.mode.kind !== 'pending') this.beginTurn();
    this.changed();
  }

  /**
   * An action of the mission's clocks on the person's turn (`app/mission-clock.ts`), whatever was open: `timeUp`, the
   * real-time limit ran out (the game ends there); `laser`, the battle satellite's laser is charged and strikes.
   */
  clockAction(type: 'timeUp' | 'laser'): void {
    this.run({ type });
    this.changed();
  }

  /** Swap of the tag pair: ends the turn, except in the front half of a tag power. */
  swapCo(): void {
    const player = this.s.current;
    this.run({ type: 'swap' });
    if (this.mode.kind !== 'gameOver' && this.s.current !== player) this.beginTurn();
    this.changed();
  }

  activateTagPower(): void {
    if (!this.canTagPower() || !isBrowsing(this.mode)) return;
    this.run({ type: 'tagPower' });
    this.changed();
  }

  activatePower(which: Exclude<PowerState, 'none'>): void {
    if (!this.canPower(which) || !isBrowsing(this.mode)) return;
    this.run({ type: 'power', which });
    this.changed();
  }

  /** The guidance lets the person's input through (always, without one). */
  protected allow(ask: GuideAsk, tile: Tile): boolean {
    return this.hooks.guide?.(ask, tile) ?? true;
  }

  protected play(p: Pending, then: Then): void {
    this.run({ type: 'move', unit: p.unit, path: p.path, then });
    this.cursor = [p.x, p.y];
  }

  /** Plays an action; false when the engine refused it (the state is unchanged). A battle's order goes to its server. */
  protected run(a: Action): boolean {
    const s = this.session;
    if (s instanceof MatchSession) {
      this.order(s, a);
      return true;
    }
    if (s instanceof DeviceSession && a.type === 'resign') {
      this.resign(s);
      return true;
    }
    let r: ReturnType<Session['apply']>;
    try {
      r = s.apply(a);
    } catch (e) {
      const message = e instanceof ActionError ? e.message : String(e);
      const computer = s.isAi();
      if (!computer) this.toast = refusalKey(message);
      this.hooks.onError?.(message, computer);
      this.mode = this.afterAction();
      return false;
    }
    this.shown(r.events, r.trapped);
    this.mode = this.afterAction();
    if (s instanceof DeviceSession && s.sendable) this.deliver(s);
    return true;
  }

  /** An action was played: its toasts, the end of the game, and the screen told. */
  private shown(events: GameEvent[], trapped: boolean, glimpse: readonly Unit[] = []): void {
    if (trapped) this.toast = 'hints.trapped';
    const deployed = events.find((e) => e.type === 'deployed');
    if (deployed?.type === 'deployed') {
      this.toast = `events.${deployed.kind}`;
      this.toastPlayer = deployed.player;
    }
    if (events.some((e) => e.type === 'gameOver')) this.over = true;
    try {
      this.hooks.onAction?.(events, trapped, glimpse);
    } catch (e) {
      // The action is played: a screen that failed to show it must not stop the game's flow.
      console.error('action not shown', e);
    }
  }

  // ---- A battle refereed by its server (docs/MATCHES.md § 8) ----

  /** The battle's request on its way to the server, or the step being taken in (tests await it: `settled`). */
  private inFlight: Promise<void> | null = null;

  /** Resolves once the battle's server has answered the last request. */
  async settled(): Promise<void> {
    while (this.inFlight) await this.inFlight;
  }

  /** Resigns the battle: not an order of the turn, the server ends it (or the seat's part in it) and tells every seat by a step or the log. */
  private resign(session: OnlineBattle): void {
    this.mode = { kind: 'pending' };
    this.inFlight = session.resign().then(
      () => {
        this.inFlight = null;
        this.mode = { kind: 'remote' };
        this.changed();
      },
      (e: unknown) => this.refused(session, e),
    );
  }

  /** Sends a person's order: the inputs wait (`pending`) until the server's step comes back. */
  private order(session: MatchSession, a: Action): void {
    if (a.type === 'resign') return this.resign(session);
    this.mode = { kind: 'pending' };
    this.inFlight = session.act(a).then(
      (p) => this.landed(session, p),
      (e: unknown) => this.refused(session, e),
    );
    this.hooks.onSent?.(a);
  }

  /** A battle between devices: the turn's chunk goes to the server (`pending`) and, once it took it, the computer turns after it are presented (`remote`). */
  private deliver(session: DeviceSession): void {
    this.mode = { kind: 'pending' };
    this.inFlight = session.send().then(
      () => {
        this.inFlight = null;
        this.mode = this.afterAction();
        if (this.mode.kind !== 'gameOver') this.beginTurn();
        this.changed();
      },
      (e: unknown) => this.refused(session, e),
    );
    this.changed();
  }

  /** The server played the order (or another seat's step came): it is presented, then the turn goes on or passes. */
  private landed(session: OnlineBattle, p: PlayedStep): void {
    this.inFlight = null;
    this.shown(p.events, p.trapped, p.glimpse);
    if (p.timedOut !== null) {
      this.toast = 'match.timeUp';
      this.toastPlayer = p.timedOut;
    }
    this.mode = this.afterAction();
    if (this.mode.kind !== 'gameOver' && !session.mine()) this.mode = { kind: 'remote' };
    this.changed();
  }

  /** The server refused the order or could not be reached: why is shown, and the view is read again (it may have moved on). */
  private refused(session: OnlineBattle, e: unknown): Promise<void> {
    this.toast = matchRefusalKey(e);
    this.hooks.onError?.(String(e), false);
    this.hooks.onRecalled?.();
    return session
      .sync()
      .catch(() => {
        // Offline: the view stays as it was, and the next poll tries again.
      })
      .then(() => {
        this.inFlight = null;
        this.mode = this.afterAction();
        if (this.mode.kind !== 'gameOver') this.beginTurn();
        this.changed();
      });
  }

  /**
   * Presents the next step of the battle's other seats (the screen calls it at the computer's pace while
   * the mode is `remote`); when none waits and the turn is the seat's, its turn begins.
   */
  remoteStep(): void {
    const s = this.session;
    if (!isOnlineBattle(s) || this.mode.kind !== 'remote' || this.inFlight) return;
    if (s instanceof DeviceSession && s.sendable) return this.deliver(s);
    if (!s.waiting) {
      if (!s.mine() && !s.ended) return;
      this.mode = this.afterAction();
      if (this.mode.kind !== 'gameOver') this.beginTurn();
      this.changed();
      return;
    }
    this.inFlight = s.next().then(
      (p) => {
        if (p?.action) this.followAi(p.action);
        if (p) this.landed(s, p);
        else this.inFlight = null;
      },
      (e: unknown) => this.refused(s, e),
    );
  }

  /**
   * Asks the battle's server what the other seats played (the screen's polling) while their turn is on
   * and nothing waits to be presented; `remoteStep` then presents what came. Rejects when it cannot be reached.
   */
  refresh(): Promise<void> {
    const s = this.session;
    if (!isOnlineBattle(s) || this.mode.kind !== 'remote' || this.inFlight || s.waiting) return Promise.resolve();
    const asked = s.sync().finally(() => {
      this.inFlight = null;
      this.changed();
    });
    this.inFlight = asked.catch(() => {
      // The caller (the polling) is told by `asked`; the flow itself goes on as it was.
    });
    return asked;
  }

  private afterAction(): Mode {
    const s = this.session;
    // A battle between devices is not over for the server until it took the chunk that ended it: the polling sends it again.
    if (s instanceof DeviceSession && s.unsent) return { kind: 'remote' };
    return this.over || this.s.winnerTeam !== null || (isOnlineBattle(s) && s.ended) ? { kind: 'gameOver' } : { kind: 'idle' };
  }
}
