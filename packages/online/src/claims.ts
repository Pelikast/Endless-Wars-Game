/**
 * A game the server's replay refuses because it was played with older rules is still the player's: what the
 * device found at its end (its claim) is then kept as "not verified". The same decision on every side that
 * replays (both edge functions, `verify:pending`, `LocalService`).
 */
import { RANKS, type Rank } from '@awm/engine';
import { RULES_REVISION } from './rules-revision.js';
import { isInt, isObject, MAX_DAYS } from './validate.js';

/** What the device found at the end of a game; score and rank only on the missions the games rank. */
export interface RunClaim {
  days: number;
  unitsLost: number;
  score?: number;
  rank?: Rank;
}

/** Bounds of a claim, far above any game and within the columns that keep it. */
const MAX_UNITS_LOST = 100_000;
const MAX_SCORE = 999;

/** A claim as sent: every field checked, anything else dropped; null when it cannot be kept. */
export function checkClaim(v: unknown): RunClaim | null {
  if (!isObject(v) || !isInt(v.days, 1, MAX_DAYS) || !isInt(v.unitsLost, 0, MAX_UNITS_LOST)) return null;
  const claim = { days: v.days, unitsLost: v.unitsLost };
  if (v.score === undefined && v.rank === undefined) return claim;
  const rank = RANKS.find((r) => r === v.rank);
  return rank && isInt(v.score, 0, MAX_SCORE) ? { ...claim, score: v.score, rank } : null;
}

/** The reasons a replay gives that a change of the rules or of the computer player explains. */
const EXPLAINED_BY_RULES: readonly string[] = ['aiMismatch', 'ai', 'illegal', 'fog', 'afterEnd', 'unfinished', 'setup', 'days'];

/**
 * What becomes of a game the replay refused for `reason`, started at rules revision `rules` (none said:
 * a client older than the revisions, 0): kept as not verified when it claims a result and older rules
 * can explain the refusal, else rejected.
 */
export function refusal(reason: string, rules: number | undefined | null, claim: RunClaim | null): 'unverified' | 'rejected' {
  return claim && (rules ?? 0) < RULES_REVISION && EXPLAINED_BY_RULES.includes(reason) ? 'unverified' : 'rejected';
}
