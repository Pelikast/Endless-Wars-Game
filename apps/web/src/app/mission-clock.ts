import type { DialogueMoment, GameEvent, SatelliteMoment } from '@awm/engine';
import type { Controller } from '../game/controller.js';
import { chargePercent, chargeRuns, CHARGED_PERCENT, clockRuns, clockText, laserFiresNow, timeLimitOf, TurnClock } from '../game/time-limit.js';
import { t } from '../i18n/index.js';
import type { SavedGame } from '../settings.js';

/** Play time between two saves of a running clock: a page closed without warning loses no more. */
const SAVE_EVERY_MS = 10_000;

/**
 * A mission's clocks on screen (`game/time-limit.ts`), which the engine does not have: the real-time
 * limit, counted on the person's turns of the timed team (`timeUp` at zero), and the battle satellite's
 * laser charge, counted on every turn while it stands (`laser` once full, on the person's free cursor,
 * with its scenes: charged to 90 %, the first shot, a charge dispersed by a missile). Both stop while
 * the page is hidden (as the DS stops with its lid shut) and while a dialogue scene shows, are shown on
 * the top plate and are kept with the game.
 */
export class MissionClock {
  private readonly limit: TurnClock | null;
  private readonly charge: TurnClock | null;
  /** The 90 % scene was looked at in this charge (list 6 runs it once per charge). */
  private warned = false;
  private shown: string | null = null;
  private savedAt: number;
  private readonly onHidden = () => {
    if (document.hidden) this.save();
  };

  constructor(
    private readonly ctrl: Controller,
    resumed: Pick<SavedGame, 'clock' | 'charge'>,
    /** The top plate's text (null: nothing to show). */
    private readonly show: (text: string | null) => void,
    /** Keeps the game with the time counted so far. */
    private readonly save: () => void,
    /** A satellite moment due now (the dialogue director looks for its scenes). */
    private readonly moment: (m: DialogueMoment) => void,
  ) {
    const s = ctrl.session.state;
    const limit = timeLimitOf(s);
    this.limit = limit ? new TurnClock(limit.seconds, resumed.clock ?? 0) : null;
    this.charge = s.satellite ? new TurnClock(s.satellite.charge, resumed.charge ?? 0) : null;
    this.warned = this.charge !== null && chargePercent(this.charge) >= CHARGED_PERCENT;
    this.savedAt = this.counted;
    if (this.limit || this.charge) document.addEventListener('visibilitychange', this.onHidden);
  }

  /** What the save keeps of the clocks (`SavedGame.clock`, `SavedGame.charge`). */
  saved(): Pick<SavedGame, 'clock' | 'charge'> {
    return { ...(this.limit ? { clock: Math.round(this.limit.usedMs) } : {}), ...(this.charge ? { charge: Math.round(this.charge.usedMs) } : {}) };
  }

  /** One frame of `dt` ms; `paused`: a dialogue scene shows. */
  frame(dt: number, paused: boolean): void {
    const { session, mode } = this.ctrl;
    const s = session.state;
    const running = !paused && !document.hidden && mode.kind !== 'gameOver';
    const limit = timeLimitOf(s);
    if (running && this.limit && limit && !session.isAi() && clockRuns(s, limit) && this.limit.run(dt)) return this.ctrl.clockAction('timeUp');
    if (running && this.charge && chargeRuns(s)) this.charge.run(dt);
    if (running && this.charge && mode.kind === 'idle' && !session.isAi() && laserFiresNow(s)) {
      if (!this.warned && chargePercent(this.charge) >= CHARGED_PERCENT) {
        this.warned = true;
        this.raise('charged');
      }
      if (this.charge.up) return this.ctrl.clockAction('laser');
    }
    if (this.counted - this.savedAt >= SAVE_EVERY_MS) {
      this.savedAt = this.counted;
      this.save();
    }
    this.display();
  }

  /**
   * An action's events: a missile on the satellite or the laser's shot disperses the charge
   * (`func_020f20fc`, `func_020f2134`). Returns the moments they bring: the first shot, or a charge of
   * 90 % or more dispersed before the laser ever fired.
   */
  acted(events: GameEvent[]): DialogueMoment[] {
    const s = this.ctrl.session.state;
    const charge = this.charge;
    if (!charge || !s.satellite) return [];
    const out: DialogueMoment[] = [];
    const at = { day: s.day, player: s.current };
    for (const e of events) {
      if (e.type !== 'laser' && !(e.type === 'satellite' && e.what !== 'seized')) continue;
      if (e.type === 'laser' && s.satellite.shots === 1) out.push({ type: 'satellite', is: 'fired', ...at });
      if (e.type === 'satellite' && e.what === 'hit' && !s.satellite.shots && chargePercent(charge) >= CHARGED_PERCENT) out.push({ type: 'satellite', is: 'discharged', ...at });
      charge.usedMs = 0;
      this.warned = false;
    }
    this.savedAt = Math.min(this.savedAt, this.counted);
    return out;
  }

  destroy(): void {
    document.removeEventListener('visibilitychange', this.onHidden);
  }

  private raise(is: SatelliteMoment): void {
    const s = this.ctrl.session.state;
    this.moment({ type: 'satellite', is, day: s.day, player: s.current });
  }

  /** The time both clocks have counted: a save every `SAVE_EVERY_MS` of it. */
  private get counted(): number {
    return (this.limit?.usedMs ?? 0) + (this.charge?.usedMs ?? 0);
  }

  /** The top plate: the time left while the limit counts, the satellite's HP and charge while it stands. */
  private display(): void {
    const s = this.ctrl.session.state;
    const parts: string[] = [];
    if (this.limit && timeLimitOf(s)) parts.push(t('hud.clock', { time: clockText(this.limit.left) }));
    if (this.charge && s.satellite && chargeRuns(s)) parts.push(t('hud.satellite', { hp: s.satellite.hp, max: s.satellite.maxHp, charge: chargePercent(this.charge) }));
    const text = parts.length ? parts.join(' · ') : null;
    if (text === this.shown) return;
    this.shown = text;
    this.show(text);
  }
}
