import type { GameState, Ruleset } from '@awm/engine';
import { fogTrap, rulesFor, startGame, type GameSetup } from '../../game.js';
import { errorText, MAX_DAYS, sameAction, type Checked } from '../../validate.js';
import { applyChecked, claimedEnd, computerAction, defeatedSeats, type DeviceCheckpoint, type DevicePosition } from './turns.js';
import { forcePass, inPlay, settleTurn, startProgress, walkChunk } from './walk.js';
import type { DeviceEntry, DeviceProgress, DeviceTurn, ForcedAction, SeatPlan } from './types.js';

/**
 * Replaying the log of a battle between devices with the engine and checking it (docs/MATCHES.md
 * § 13.4): the turn order the server walks, the computer's actions, the humans' legality, the
 * armies each turn defeated and the end each chunk claims.
 */

/** A log replayed to its last entry (a checkpoint a device can keep), or the entry that broke it and why. */
export type DeviceReplay = ({ ok: true } & DeviceCheckpoint) | { ok: false; seq: number; reason: string; detail?: string };

const fail = (reason: string, detail?: string): { ok: false; reason: string; detail?: string } => ({ ok: false, reason, ...(detail !== undefined ? { detail } : {}) });
const sameSeats = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((s) => b.includes(s));

/** One action of an army's turn, checked against who plays it, then played in place. */
function playAction(state: GameState, rules: Ruleset, human: boolean, forced: ForcedAction | undefined, action: DeviceTurn['actions'][number]): Checked<null> {
  if (forced) return sameAction(action, { type: forced }) ? applyChecked(state, rules, action) : fail('forced');
  if (!human) {
    const expected = computerAction(state, rules);
    if (!expected.ok) return expected;
    return sameAction(expected.value, action) ? applyChecked(state, rules, action) : fail('aiMismatch');
  }
  try {
    // A move whose path runs into an unseen enemy (fog, dived) is recorded as the Wait it becomes: anything else saw what was hidden.
    if (fogTrap(state, rules, action).trapped) return fail('fog');
  } catch (e) {
    return fail('illegal', errorText(e));
  }
  return applyChecked(state, rules, action);
}

/**
 * One army's turn replayed in place: its actions all played while it is the engine's current army
 * and the battle goes on, the turn passed (or the battle ended) after the last, its `out` exactly the
 * armies defeated during it.
 */
function playTurn(rules: Ruleset, plan: SeatPlan, state: GameState, progress: DeviceProgress, turn: DeviceTurn): Checked<null> {
  const seat = turn.seat;
  if (state.current !== seat) return fail('seat', `${seat}`);
  const human = plan[seat]?.by === 'human';
  const forced = progress.forced[seat]?.[0];
  const was = defeatedSeats(state);
  for (const [i, action] of turn.actions.entries()) {
    if (state.winnerTeam !== null || state.current !== seat) return fail('late', `${i}`);
    const played = playAction(state, rules, human, forced, action);
    if (!played.ok) return { ...played, detail: played.detail ? `${i}: ${played.detail}` : `${i}` };
  }
  if (state.winnerTeam === null && state.current === seat) return fail('unfinished');
  if (!sameSeats(turn.out, defeatedSeats(state).filter((s) => !was.includes(s)))) return fail('out');
  return state.day > MAX_DAYS ? fail('days') : { ok: true, value: null };
}

/** A chunk sent by `entry.seat` replayed in place from `pos`: the walk first, then every army turn on the engine, then the claimed end. */
function replayChunk(rules: Ruleset, plan: SeatPlan, pos: DevicePosition, entry: Extract<DeviceEntry, { kind: 'turn' }>): Checked<DeviceProgress> {
  const { state } = pos;
  if (entry.seat !== pos.progress.current) return fail('sender');
  const walked = walkChunk(plan, pos.progress, entry.seat, entry.turns, entry.ended);
  if (!walked.ok) return walked;
  let progress = pos.progress;
  for (const [i, turn] of entry.turns.entries()) {
    const played = playTurn(rules, plan, state, progress, turn);
    if (!played.ok) return { ...played, detail: played.detail ? `turn ${i}, action ${played.detail}` : `turn ${i}` };
    progress = settleTurn(progress, turn);
  }
  const claim = claimedEnd(plan, state, progress);
  const claimed = entry.ended;
  if (claim ? !claimed || claim.winnerTeam !== claimed.winnerTeam : claimed) return fail('ended');
  const after = walked.value;
  // The walk and the engine must agree on whose turn it is and on which day, or the log's order is not the engine's.
  return after.ended || (state.current === after.army && state.day === after.day) ? { ok: true, value: after } : fail('desync');
}

/** One log entry replayed in place on `pos`: its `seq` is the next one, then a chunk, a resignation or a clock's forced turn. */
function replayEntry(rules: Ruleset, plan: SeatPlan, cp: DeviceCheckpoint, entry: DeviceEntry): Checked<DeviceCheckpoint> {
  const p = cp.progress;
  if (entry.seq !== cp.seq + 1) return fail('gap');
  if (p.ended) return fail('ended');
  const { seat } = entry;
  const next = (progress: DeviceProgress): Checked<DeviceCheckpoint> => ({ ok: true, value: { seq: entry.seq, state: cp.state, progress } });
  if (entry.kind === 'turn') {
    const done = replayChunk(rules, plan, cp, entry);
    return done.ok ? next(done.value) : done;
  }
  const forced = entry.kind === 'resign' ? 'resign' : entry.kind === 'timeout' ? entry.action : null;
  if (forced !== 'endTurn' && forced !== 'resign') return fail('entry');
  if (plan[seat]?.by !== 'human' || !inPlay(p, seat) || (entry.kind === 'timeout' && seat !== p.current)) return fail('seat');
  return next(forcePass(plan, p, seat, forced));
}

/** The rules and the position a replay starts from: the setup's own start, or a copy of the checkpoint (the caller's stays untouched). */
function startOf(setup: GameSetup, plan: SeatPlan, from: DeviceCheckpoint | undefined): Checked<{ rules: Ruleset; cp: DeviceCheckpoint }> {
  try {
    if (from) return { ok: true, value: { rules: rulesFor(setup.map, setup.base).rules, cp: { ...from, state: structuredClone(from.state) } } };
    const game = startGame(setup);
    return { ok: true, value: { rules: game.rules, cp: { seq: 0, state: game.state, progress: startProgress(plan) } } };
  } catch (e) {
    return fail('setup', errorText(e));
  }
}

/**
 * Replays a battle's log from its setup (or from `from`, a checkpoint of an earlier replay) and
 * checks it as § 13.4 says, entry by entry in `seq` order (`gap` when they do not follow the
 * checkpoint's). A refusal carries the failing entry's `seq` and a reason: the walk's own
 * (`order`, `human`, `forced`, `own`...), `sender`, `seat`, `entry`, `ended` (the battle is over or
 * the claimed end is not the engine's), `aiMismatch`, `ai`, `fog`, `illegal`, `late` (an action after
 * its turn passed or the battle ended), `unfinished`, `out`, `days`, `desync`, `setup`. Never throws.
 */
export function replayDevices(setup: GameSetup, plan: SeatPlan, entries: readonly DeviceEntry[], from?: DeviceCheckpoint): DeviceReplay {
  const start = startOf(setup, plan, from);
  if (!start.ok) return { ...start, seq: from?.seq ?? 0 };
  const { rules } = start.value;
  let cp = start.value.cp;
  if (plan.length !== cp.state.players.length) return { ok: false, seq: cp.seq, reason: 'setup', detail: 'plan' };
  for (const entry of entries) {
    let done: Checked<DeviceCheckpoint>;
    try {
      done = replayEntry(rules, plan, cp, entry);
    } catch (e) {
      // The log comes from a database or the network: an entry of an unexpected shape is a refusal, never a crash.
      done = fail('entry', errorText(e));
    }
    if (!done.ok) return { ...done, seq: entry.seq };
    cp = done.value;
  }
  return { ok: true, ...cp };
}
