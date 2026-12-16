import type { Controller } from '../game/controller.js';
import { clockRuns, clockText, timeLimitOf, TurnClock } from '../game/time-limit.js';

/** Play time between two saves of a running clock: a page closed without warning loses no more. */
const SAVE_EVERY_MS = 10_000;

/**
 * A game's real-time limit on screen (`game/time-limit.ts`): the clock runs on the person's turns
 * of the timed team, stops while the page is hidden (as the DS stops with its lid shut) and while a
 * dialogue scene shows, is shown on the top plate, is kept with the game, and plays `timeUp` at zero.
 */
export class LimitClock {
  private readonly clock: TurnClock | null;
  private shown: number | null = null;
  private savedAt: number;
  private readonly onHidden = () => {
    if (document.hidden && this.clock) this.save();
  };

  constructor(
    private readonly ctrl: Controller,
    usedMs: number,
    private readonly show: (text: string) => void,
    /** Keeps the game with the time used so far. */
    private readonly save: () => void,
  ) {
    const limit = timeLimitOf(ctrl.session.state);
    this.clock = limit ? new TurnClock(limit.seconds, usedMs) : null;
    this.savedAt = usedMs;
    if (this.clock) document.addEventListener('visibilitychange', this.onHidden);
  }

  /** The time used, for the save; undefined without a time limit. */
  get usedMs(): number | undefined {
    return this.clock?.usedMs;
  }

  /** One frame of `dt` ms; `paused`: a dialogue scene shows. */
  frame(dt: number, paused: boolean): void {
    const clock = this.clock;
    if (!clock) return;
    const { session, mode } = this.ctrl;
    const limit = timeLimitOf(session.state);
    if (limit && !paused && !document.hidden && mode.kind !== 'gameOver' && !session.isAi() && clockRuns(session.state, limit)) {
      if (clock.run(dt)) this.ctrl.timeUp();
      else if (clock.usedMs - this.savedAt >= SAVE_EVERY_MS) {
        this.savedAt = clock.usedMs;
        this.save();
      }
    }
    if (clock.left !== this.shown) {
      this.shown = clock.left;
      this.show(clockText(clock.left));
    }
  }

  destroy(): void {
    document.removeEventListener('visibilitychange', this.onHidden);
  }
}
