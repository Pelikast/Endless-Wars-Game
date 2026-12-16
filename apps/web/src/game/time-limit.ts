import { sameTeam, satelliteStands, type GameState, type Objective } from '@awm/engine';

/**
 * A mission's real-time limit (objective `timeLimit`, Dual Strike's op 90): the play time the timed
 * team's turns have used, kept by the client since the engine has no clock. When it is used up the
 * client plays `timeUp`, which the server replays as sent.
 */

export type TimeLimit = Extract<Objective, { type: 'timeLimit' }>;

/** Longest step one frame may add: a frame that comes late after the page slept is not play time. */
export const MAX_STEP_MS = 250;

/** The game's time limit, while its winner is still in: null when it has none, it was cleared (op 91) or the game is over. */
export function timeLimitOf(s: GameState): TimeLimit | null {
  if (s.winnerTeam !== null || s.timeLimitCleared) return null;
  return s.objectives.find((o): o is TimeLimit => o.type === 'timeLimit' && !s.players[o.player]?.defeated) ?? null;
}

/** True when the clock runs on this turn: the time limit counts the current player's team (`Team_GetSecondsUsed`). */
export const clockRuns = (s: GameState, limit: TimeLimit): boolean => sameTeam(s, limit.timed, s.current);

/** The seconds left as the top screen shows them, minutes then seconds ("29:59"). */
export function clockText(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * The time used against a limit of `seconds`. `TimeLimit_GetFramesLeft` compares whole seconds:
 * the time is up once the seconds used reach the limit. The game sums each player's own whole
 * seconds; one sum for the team differs from it by less than a second per player.
 */
export class TurnClock {
  constructor(
    readonly seconds: number,
    /** Milliseconds used so far (`SavedGame.clock`). */
    public usedMs = 0,
  ) {}

  /** Adds `dt` ms of the timed team's play (at most `MAX_STEP_MS`); true once the time is up. */
  run(dt: number): boolean {
    this.usedMs = Math.min(this.seconds * 1000, this.usedMs + Math.max(0, Math.min(dt, MAX_STEP_MS)));
    return this.up;
  }

  get up(): boolean {
    return this.left === 0;
  }

  /** Whole seconds left. */
  get left(): number {
    return Math.max(0, this.seconds - Math.floor(this.usedMs / 1000));
  }
}

/**
 * The battle satellite's laser (engine satellite.ts): its charge counts every frame of play, whoever's turn
 * it is, while the satellite stands (`EffectScene_TickProgress`, called by `Game_TickPlayerTimer`).
 */
export const chargeRuns = (s: GameState): boolean => satelliteStands(s);

/** `func_020f22c8`: the charge is at 90 % or more (whole percent): the satellite stops to charge, the player is warned. */
export const CHARGED_PERCENT = 90;

/** The charge in whole percent of its full time (`charge * 100 / full`, as the game divides). */
export const chargePercent = (c: TurnClock): number => Math.floor((c.usedMs * 100) / (c.seconds * 1000));

/**
 * The laser fires on this turn once charged: list 6 runs from the player's free cursor, so not on the
 * satellite's own team's turns (the engine refuses `laser` there).
 */
export const laserFiresNow = (s: GameState): boolean => !!s.satellite && satelliteStands(s) && !sameTeam(s, s.current, s.satellite.owner);
