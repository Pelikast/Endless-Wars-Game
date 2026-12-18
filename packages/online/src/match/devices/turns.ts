import { applyAction, type Action, type GameState, type Ruleset } from '@awm/engine';
import { nextAiAction, type AiLevel } from '@awm/ai';
import { fogTrap } from '../../game.js';
import { errorText, type Checked } from '../../validate.js';
import type { MatchOutcome, Seat } from '../types.js';
import { humansInPlay } from './walk.js';
import type { DeviceProgress, SeatPlan } from './types.js';

/**
 * What the replay of a battle between devices and the building of its chunks share (docs/MATCHES.md
 * § 13.4): the computer's action, the armies a turn defeated, the end a chunk must claim, and the
 * position (engine state + the walk's progress) both of them carry from turn to turn.
 */

/** Every computer seat of a battle between devices plays at Normal. */
export const DEVICE_AI_LEVEL: AiLevel = 'normal';

/** The battle as a device holds it: the engine state and where the server's walk stands. */
export interface DevicePosition {
  state: GameState;
  progress: DeviceProgress;
}

/** A position after the log's entry `seq`: what a device keeps so that it replays only the entries it lacks. */
export interface DeviceCheckpoint extends DevicePosition {
  seq: number;
}

/** The action the computer plays in `state` (the AI's, after the fog trap, as the games record it), or the reason it cannot be had. */
export function computerAction(state: GameState, rules: Ruleset): Checked<Action> {
  try {
    return { ok: true, value: fogTrap(state, rules, nextAiAction(state, rules, DEVICE_AI_LEVEL)).action };
  } catch (e) {
    return { ok: false, reason: 'ai', detail: errorText(e) };
  }
}

/** Plays `action` in place; the engine's refusal as a reason (the state may then be partly changed: the caller drops it). */
export function applyChecked(state: GameState, rules: Ruleset, action: Action): Checked<null> {
  try {
    applyAction(state, rules, action);
    return { ok: true, value: null };
  } catch (e) {
    return { ok: false, reason: 'illegal', detail: errorText(e) };
  }
}

/** The armies the engine has defeated. */
export const defeatedSeats = (state: GameState): Seat[] => state.players.flatMap((p, i) => (p.defeated ? [i] : []));

/** The armies in `after` that were not defeated in `before`: what a turn's `out` must list. */
export function newlyDefeated(before: GameState, after: GameState): Seat[] {
  const was = defeatedSeats(before);
  return defeatedSeats(after).filter((s) => !was.includes(s));
}

/**
 * The end a chunk claims after a turn (§ 13.2): the engine's winner when it has one, nobody when
 * the engine goes on but no human is left in play (`progress` is the walk's after the turn), else null.
 */
export function claimedEnd(plan: SeatPlan, state: GameState, progress: DeviceProgress): MatchOutcome | null {
  if (state.winnerTeam !== null) return { winnerTeam: state.winnerTeam };
  return humansInPlay(plan, progress).length ? null : { winnerTeam: null };
}
