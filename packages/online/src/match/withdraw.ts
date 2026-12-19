import type { Checked } from '../validate.js';
import { seatsOf } from './lobby.js';
import type { MatchSeat, Seat } from './types.js';

/**
 * Cancelling a battle that has not started, and leaving it (docs/MATCHES.md § 13.7): the creator
 * cancels it for everyone, a player who joined takes their seat back. Pure and shared by the `match`
 * edge function and `LocalMatches`, whichever the kind of the battle (both keep `seats`).
 */

/** What the caller knows of the battle beside its seats: who made it, whether it started, whether it was cancelled already. */
export interface BattleFacts {
  /** null once the creator's account is deleted: nobody can cancel then, the invitation expires. */
  creator: string | null;
  started: boolean;
  cancelled: boolean;
}

export type Withdrawal = 'cancel' | 'leave';

/** What a withdrawal does: `seats` freed (leaving), and whether there is nothing left to do (the battle was cancelled already: a retry after a lost answer). */
export interface WithdrawPlan {
  seats: Seat[];
  done: boolean;
}

/**
 * Reasons: `notParticipant` (no seat), `notCreator` (cancel by a joined player), `creator` (leave by
 * the creator, who cancels instead), `started` (the battle began: only Resign remains).
 */
export function planWithdrawal(op: Withdrawal, battle: { seats: (MatchSeat | null)[] }, facts: BattleFacts, user: string): Checked<WithdrawPlan> {
  const held = seatsOf(battle, user);
  if (!held.length) return { ok: false, reason: 'notParticipant' };
  const isCreator = facts.creator === user;
  if (op === 'cancel' && !isCreator) return { ok: false, reason: 'notCreator' };
  if (op === 'leave' && isCreator) return { ok: false, reason: 'creator' };
  if (facts.cancelled) return { ok: true, value: { seats: [], done: true } };
  if (facts.started) return { ok: false, reason: 'started' };
  return { ok: true, value: { seats: op === 'leave' ? held : [], done: false } };
}

/** The seats of a battle once `freed` ones are given back (a free seat is null, as before anyone joined). */
export const withoutSeats = (seats: readonly (MatchSeat | null)[], freed: readonly Seat[]): (MatchSeat | null)[] => seats.map((s, i) => (freed.includes(i) ? null : s));
