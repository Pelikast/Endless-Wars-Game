import { ActionError, canUsePower, canUseTagPower, unitById, type Action, type GameEvent, type PowerState, type Then } from '@awm/engine';
import { nextAiAction, type Tile } from '@awm/ai';
import { homeTile } from './cursor.js';
import { followed } from './focus.js';
import type { GuideAsk } from './guide.js';
import { isBrowsing, type Mode, type Pending } from './modes.js';
import { refusalFallback, refusalKey } from './refusals.js';
import type { Session } from './session.js';

/** Requests the controller cannot serve itself: screens owned by the UI. */
export type UiRequest = 'rules' | 'settings' | 'quit' | 'restart';

export interface ControllerHooks {
  onAction?: (events: GameEvent[], trapped: boolean) => void;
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
    readonly session: Session,
    protected hooks: ControllerHooks = {},
  ) {
    this.cursor = homeTile(this.s);
    if (session.state.winnerTeam !== null) this.mode = { kind: 'gameOver' };
    else this.beginTurn();
  }

  /**
   * Start of a turn: the computer plays at once; between two humans sharing
   * the device, the "day N" screen hides the board (the game screen shows the
   * day banner otherwise).
   */
  private beginTurn(): void {
    if (this.session.isAi()) {
      this.mode = { kind: 'ai' };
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
      this.endTurn();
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
    const a = this.session.undo();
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


  endTurn(confirmed = false): void {
    const held = !confirmed && this.mode.kind !== 'ai' && (!this.allow('end', this.cursor) || this.hooks.beforeEndTurn?.());
    if (held) {
      this.changed();
      return;
    }
    this.run({ type: 'endTurn' });
    if (this.mode.kind !== 'gameOver') this.beginTurn();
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

  /** Plays an action; false when the engine refused it (the state is unchanged). */
  protected run(a: Parameters<Session['apply']>[0]): boolean {
    let r: ReturnType<Session['apply']>;
    try {
      r = this.session.apply(a);
    } catch (e) {
      const message = e instanceof ActionError ? e.message : String(e);
      const computer = this.session.isAi();
      if (!computer) this.toast = refusalKey(message);
      this.hooks.onError?.(message, computer);
      this.mode = this.afterAction();
      return false;
    }
    if (r.trapped) this.toast = 'hints.trapped';
    const deployed = r.events.find((e) => e.type === 'deployed');
    if (deployed?.type === 'deployed') {
      this.toast = `events.${deployed.kind}`;
      this.toastPlayer = deployed.player;
    }
    if (r.events.some((e) => e.type === 'gameOver')) this.over = true;
    try {
      this.hooks.onAction?.(r.events, r.trapped);
    } catch (e) {
      // The action is played: a screen that failed to show it must not stop the game's flow.
      console.error('action not shown', e);
    }
    this.mode = this.afterAction();
    return true;
  }

  private afterAction(): Mode {
    return this.over || this.s.winnerTeam !== null ? { kind: 'gameOver' } : { kind: 'idle' };
  }
}
