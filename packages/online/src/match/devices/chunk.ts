import { MAX_ACTIONS, type Checked } from '../../validate.js';
import type { Action, GameState, Ruleset } from '@awm/engine';
import type { MatchOutcome, Seat } from '../types.js';
import { applyChecked, claimedEnd, computerAction, newlyDefeated, type DevicePosition } from './turns.js';
import { nextArmy, settleTurn } from './walk.js';
import type { DeviceProgress, DeviceTurn, SeatPlan } from './types.js';

/**
 * Building the chunk a human's device sends (docs/MATCHES.md §§ 13.1, 13.4): the forced and computer
 * turns pending before the human's own turn, then, once it is played, the ones after it up to the
 * next human who must play. They play the computer with the same functions the replay checks it
 * with, so a chunk built here is what `walkChunk` and `replayDevices` accept.
 */

/**
 * Turns played on a copy of a position, and the end the chunk claims once the battle is over for the devices.
 * `complete`: the sender has no own turn to play (the battle ended, or the sender was defeated by a turn before
 * its own), so `turns` is the whole chunk, already played up to the next human who must play.
 */
export interface DeviceChunk extends DevicePosition {
  turns: DeviceTurn[];
  ended: MatchOutcome | null;
  complete: boolean;
}

const fail = (reason: string, detail?: string): { ok: false; reason: string; detail?: string } => ({ ok: false, reason, ...(detail !== undefined ? { detail } : {}) });

/** A computer army's whole turn, played in place: the AI's actions up to the one that passes the turn. */
function computerTurn(state: GameState, rules: Ruleset, seat: Seat, logged: number): Checked<Action[]> {
  const actions: Action[] = [];
  while (state.current === seat && state.winnerTeam === null) {
    if (logged + actions.length >= MAX_ACTIONS) return fail('log');
    const next = computerAction(state, rules);
    if (!next.ok) return next;
    const played = applyChecked(state, rules, next.value);
    if (!played.ok) return played;
    actions.push(next.value);
  }
  return { ok: true, value: actions };
}

/** One forced or computer army's turn at the walk's next army, played in place; null where a human who is not forced must play. */
function pendingTurn(state: GameState, rules: Ruleset, plan: SeatPlan, p: DeviceProgress): Checked<DeviceTurn | null> {
  const seat = p.army;
  if (state.current !== seat) return fail('desync', `${seat}`);
  const forced = p.forced[seat]?.[0];
  if (!forced && plan[seat]?.by === 'human') return { ok: true, value: null };
  const before = structuredClone(state);
  let actions: Action[];
  if (forced) {
    const played = applyChecked(state, rules, { type: forced });
    if (!played.ok) return played;
    actions = [{ type: forced }];
  } else {
    const played = computerTurn(state, rules, seat, p.actions);
    if (!played.ok) return played;
    actions = played.value;
  }
  return { ok: true, value: { seat, actions, out: newlyDefeated(before, state) } };
}

/**
 * The walk's progress once `turn` is in the log, and whether the battle is over for the devices: the
 * engine's end, or no human left in play (`ended`); else the next army, and the human who must send the next chunk when it is one.
 */
function afterTurn(plan: SeatPlan, state: GameState, p: DeviceProgress, turn: DeviceTurn): { progress: DeviceProgress; ended: MatchOutcome | null } {
  const settled = settleTurn(p, turn);
  const ended = claimedEnd(plan, state, settled);
  if (ended) return { progress: { ...settled, current: null, ended }, ended };
  return { progress: { ...settled, ...nextArmy(turn.seat, settled.day, plan.length, settled.out) }, ended: null };
}

/** Plays the forced and computer turns from `pos` until a human who is not forced must play, or the battle is over. */
function playUntilHuman(rules: Ruleset, plan: SeatPlan, pos: DevicePosition): Checked<DeviceChunk> {
  const state = pos.state;
  let progress = pos.progress;
  const turns: DeviceTurn[] = [];
  for (;;) {
    const turn = pendingTurn(state, rules, plan, progress);
    if (!turn.ok) return turn;
    if (!turn.value) return { ok: true, value: { state, progress: { ...progress, current: progress.army }, turns, ended: null, complete: false } };
    turns.push(turn.value);
    const after = afterTurn(plan, state, progress, turn.value);
    progress = after.progress;
    if (after.ended) return { ok: true, value: { state, progress, turns, ended: after.ended, complete: true } };
  }
}

/**
 * The turns pending before the sender's own: from `pos` (the replayed log: `progress.current` is the
 * sender), the forced turns (their lone action) and the computer's, played on a copy of the state.
 * The chunk goes on with the sender's own turn, then `playTurnsAfter`'s, unless `complete`: the battle is
 * over (`ended`), or the sender was defeated by these turns and has none to play, so they already end at the
 * next human who must play and the device sends them as they are.
 * Reasons: `ended` (nobody sends), `ai`, `illegal`, `log`, `desync`.
 */
export function playPendingTurns(rules: Ruleset, plan: SeatPlan, pos: DevicePosition): Checked<DeviceChunk> {
  const sender = pos.progress.current;
  if (sender === null || pos.progress.ended) return fail('ended');
  const played = playUntilHuman(rules, plan, { state: structuredClone(pos.state), progress: pos.progress });
  if (!played.ok || played.value.ended) return played;
  const { progress } = played.value;
  if (progress.out.includes(sender)) return { ok: true, value: { ...played.value, complete: true } };
  return progress.army === sender ? played : fail('desync');
}

/**
 * The turn the sender played: `actions` applied on `before` gave `after`; its `out` is the armies
 * those actions defeated.
 */
export const ownTurn = (before: GameState, after: GameState, seat: Seat, actions: Action[]): DeviceTurn => ({ seat, actions, out: newlyDefeated(before, after) });

/**
 * The turns after the sender's own: from `pos` (what `playPendingTurns` returned, with `own`'s actions
 * played on its state), the computer's and forced turns up to the next human who must play. The
 * chunk is the pending turns, `own`, then these; `ended` is the claim it carries when the battle is
 * over (the sender's own turn may end it). The result's `progress` is what `walkChunk` gives for the
 * chunk. Reasons: `own` (the turn is not the sender's, or has not passed), `ai`, `illegal`, `log`, `desync`.
 */
export function playTurnsAfter(rules: Ruleset, plan: SeatPlan, pos: DevicePosition, own: DeviceTurn): Checked<DeviceChunk> {
  const { state, progress } = pos;
  if (own.seat !== progress.army || !own.actions.length || (state.winnerTeam === null && state.current === own.seat)) return fail('own');
  const first = afterTurn(plan, state, progress, own);
  if (first.ended) return { ok: true, value: { state, progress: first.progress, turns: [], ended: first.ended, complete: true } };
  return playUntilHuman(rules, plan, { state: structuredClone(state), progress: first.progress });
}
