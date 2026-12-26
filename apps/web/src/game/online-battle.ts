import type { Action, GameEvent, GameState, Unit } from '@awm/engine';
import { OnlineError, type MatchKind } from '@awm/online';
import type { GameSession } from './session.js';

/**
 * What the turn flow and the screen read of an online battle, whoever referees it: its server
 * (`MatchSession`, docs/MATCHES.md § 8) or the players' devices (`DeviceSession`, § 13). Both keep
 * the other seats' steps in a queue the screen presents one by one, and read the server again on demand.
 */

/** A step to present: the action as the seat saw it (null: it saw nothing of it) and its events. */
export interface PlayedStep {
  action: Action | null;
  events: GameEvent[];
  /** The order was cut short by an enemy the army did not see (the server played Wait where it stopped). */
  trapped: boolean;
  /** The army whose turn the clock ended (the server's tick), else null. */
  timedOut: number | null;
  /** Units the step shows crossing the seat's sight that neither view holds, where it first saw them (`MatchStep.glimpse`). */
  glimpse: Unit[];
}

export interface OnlineBattle extends GameSession {
  /** Who referees the battle; it tells an online battle from a game played on this device. */
  readonly kind: MatchKind;
  readonly id: string;
  /** The army this device plays. */
  readonly seat: number;
  /** The battle's change this device is at. */
  readonly seq: number;
  /** The battle is over, and its end is presented. */
  readonly ended: boolean;
  /** Other seats' steps wait to be presented. */
  readonly waiting: boolean;
  /** Turns this device's seat ended since the battle was opened (the notifications' question follows the first). */
  readonly turnsEnded: number;
  /** The seat may give orders: its turn, the battle not over, every step before it presented. */
  mine(): boolean;
  /** Whether the screen shows "?" for `player`'s funds (fog hides the other teams'). */
  fundsWithheld(player: number): boolean;
  /** The next other seat's step, applied to what the screen shows; null when none waits. */
  next(): Promise<PlayedStep | null>;
  /** Asks the server what changed since this device last knew: queues what the other seats played. */
  sync(): Promise<void>;
  /** Resigns the battle (at any time); what follows comes like another seat's step (`sync`). */
  resign(): Promise<void>;
}

/** The game on screen is an online battle (not a game played on this device alone). */
export const isOnlineBattle = (session: GameSession): session is OnlineBattle => 'kind' in session;

/** The team the seat plays for. */
export const seatTeam = (s: GameState, seat: number): number => s.players[seat]?.team ?? seat;

/** Another team's funds in fog: the screen shows "?" as the games do (a view holds 0 for them, a device's state holds them all). */
export const withholdsFunds = (s: GameState, seat: number, player: number): boolean => s.fog && seatTeam(s, player) !== seatTeam(s, seat);

/** The server could not be reached (or failed), as opposed to refusing the request: the same request may succeed later. */
export const isNetworkFailure = (e: unknown): boolean => !(e instanceof OnlineError) || e.code === 'network' || e.code === 'server';

/** The message key of why the server refused an order (`match.refused.*`). */
export function matchRefusalKey(e: unknown): string {
  if (isNetworkFailure(e)) return 'match.refused.network';
  const reason = e instanceof OnlineError ? (e.reason ?? '') : '';
  if (reason === 'stale' || reason === 'notYourTurn' || reason === 'ended' || reason === 'action') return `match.refused.${reason}`;
  if (reason.startsWith('undo.')) return 'match.refused.undo';
  return 'match.refused.other';
}
