import { playerAt, type Action, type GameState, type Ruleset } from '@awm/engine';
import { playAction } from '../game.js';
import { canonicalJson } from '../canonical.js';
import { errorText, MAX_ACTIONS, type Checked } from '../validate.js';
import { matchRules, seatsOf } from './lobby.js';
import { stepsFor } from './steps.js';
import { revealedTo } from './view.js';
import type { MatchNotice, MatchRecord, MatchRequest, MatchStep, MatchUndo, MatchUpdate, Seat, StepCause } from './types.js';

/**
 * Playing a battle (docs/MATCHES.md § 4.5): the one function the server and `LocalMatches` call for
 * a player's order (`playMatch`), and the clock's (`timeoutMatch`). Each change adds one to `seq`
 * and gives every seat a step; who to tell is decided here too.
 */

/** Turns ended by the clock in a row after which the army resigns. */
export const MISSED_TURNS_LIMIT = 2;

const json = (v: unknown) => JSON.stringify(v);
const fail = (reason: string, detail?: string): { ok: false; reason: string; detail?: string } => ({ ok: false, reason, ...(detail ? { detail } : {}) });

type Played = ReturnType<typeof playAction>;
interface Applied {
  record: MatchRecord;
  steps: MatchStep[];
  played: Played;
}

/**
 * Plays `action` for `seat` on the battle (from `from`, a stand-in state, when given): the new
 * record, with no undo and no retry kept (the callers set them), and every seat's step.
 */
function play(r: MatchRecord, state: GameState, rules: Ruleset, seat: Seat, action: Action, opts: { cause?: StepCause; from?: GameState } = {}): Checked<Applied> {
  if (r.log.length >= MAX_ACTIONS) return fail('log');
  let played: Played;
  try {
    played = playAction(opts.from ?? state, rules, action);
  } catch (e) {
    // The engine's ActionError, or a malformed order (a move without a path): refused, never thrown.
    // In fog its words could tell a modified client what a tile hides ("no enemy there" against
    // "no pipe seam there" for a shot into the fog), so only the reason goes back then.
    return fail('action', state.fog ? undefined : errorText(e));
  }
  // A stand-in state played out of turn: the battle is over, its turn stays where it was.
  if (opts.from) played.state.current = state.current;
  const seq = r.seq + 1;
  const change = { before: state, after: played.state, seq, actor: seat, action: played.action, events: played.events, ...(opts.cause ? { cause: opts.cause } : {}) };
  const record: MatchRecord = { ...r, state: played.state, seq, log: [...r.log, { seat, action: played.action }], undo: { block: 'none' }, last: null };
  return { ok: true, value: { record, steps: stepsFor(change, rules), played } };
}

/** The armies that resigned out of turn resign as their turn comes. */
function settle(r: MatchRecord, rules: Ruleset, steps: MatchStep[]): Checked<{ record: MatchRecord; steps: MatchStep[] }> {
  let record = r;
  const all = [...steps];
  while (record.state && record.state.winnerTeam === null && record.seats[record.state.current]?.resigned) {
    const p = play(record, record.state, rules, record.state.current, { type: 'resign' }, { cause: 'resign' });
    if (!p.ok) return p;
    record = p.value.record;
    all.push(...p.value.steps);
  }
  return { ok: true, value: { record, steps: all } };
}

/** Who to tell after a change: everyone but `callers` when it ended, else the army whose turn came. */
function noticesFor(before: GameState, after: GameState, callers: Seat[]): MatchNotice[] {
  if (after.winnerTeam !== null) return after.players.filter((p) => !callers.includes(p.index)).map((p) => ({ seat: p.index, kind: 'ended' }));
  const handed = after.current !== before.current || after.day !== before.day;
  return handed && !callers.includes(after.current) ? [{ seat: after.current, kind: 'turn' }] : [];
}

/**
 * Whether the action just played may be taken back (the client's `UndoBlock` rules, plus luck):
 * not once the turn has passed, not when it showed the team something (`revealedTo`, a fog trap),
 * not when it drew a random number (undoing would let the player try the luck again).
 */
function undoAfter(before: GameState, played: Played, rules: Ruleset, seat: Seat): MatchUndo {
  const after = played.state;
  if (after.winnerTeam !== null || after.current !== before.current || after.day !== before.day) return { block: 'none' };
  if (played.trapped || revealedTo(before, after, rules, seat)) return { block: 'revealed' };
  if (json(before.rng) !== json(after.rng)) return { block: 'luck' };
  return { state: before };
}

const update = (record: MatchRecord, steps: MatchStep[], reply: MatchStep | null, notify: MatchNotice[]): Checked<MatchUpdate> => ({ ok: true, value: { record, steps, reply, notify } });
const replyOf = (steps: MatchStep[], seat: Seat, seq: number) => steps.find((s) => s.seat === seat && s.seq === seq) ?? null;

function act(r: MatchRecord, state: GameState, rules: Ruleset, seat: Seat, action: Action, callers: Seat[]): Checked<MatchUpdate> {
  const p = play(r, state, rules, seat, action);
  if (!p.ok) return p;
  const { played } = p.value;
  const reply = replyOf(p.value.steps, seat, r.seq + 1);
  const seats = r.seats.map((s, i) => (s && i === seat && s.missed ? { ...s, missed: 0 } : s));
  const record: MatchRecord = { ...p.value.record, seats, undo: undoAfter(state, played, rules, seat), last: reply && { seat, seq: r.seq, action, reply } };
  const settled = settle(record, rules, p.value.steps);
  if (!settled.ok) return settled;
  return update(settled.value.record, settled.value.steps, reply, noticesFor(state, settled.value.record.state ?? played.state, callers));
}

function undo(r: MatchRecord, state: GameState, rules: Ruleset, seat: Seat): Checked<MatchUpdate> {
  if (!('state' in r.undo)) return fail(`undo.${r.undo.block}`);
  const back = r.undo.state;
  const seq = r.seq + 1;
  const steps = stepsFor({ before: state, after: back, seq, actor: seat, action: null, events: [], cause: 'undo' }, rules);
  const record: MatchRecord = { ...r, state: back, seq, log: r.log.slice(0, -1), undo: { block: 'once' }, last: null };
  return update(record, steps, replyOf(steps, seat, seq), []);
}

/**
 * Resigning. On its turn the army resigns through the engine. Out of turn, when that ends the
 * battle it is played at once from a stand-in state where it is that army's turn (the engine's
 * `resign` acts for the current army); otherwise the army resigns as soon as its turn comes.
 */
function resign(r: MatchRecord, state: GameState, rules: Ruleset, held: Seat[]): Checked<MatchUpdate> {
  const seat = held.find((s) => s === state.current) ?? held.find((s) => !playerAt(state, s).defeated);
  if (seat === undefined) return fail('defeated');
  const now = seat === state.current;
  const p = play(r, state, rules, seat, { type: 'resign' }, { cause: 'resign', ...(now ? {} : { from: { ...state, current: seat } }) });
  if (!p.ok) return p;
  if (now || p.value.played.state.winnerTeam !== null) {
    const settled = settle(p.value.record, rules, p.value.steps);
    if (!settled.ok) return settled;
    return update(settled.value.record, settled.value.steps, replyOf(p.value.steps, seat, r.seq + 1), noticesFor(state, settled.value.record.state ?? state, held));
  }
  const seats = r.seats.map((s, i) => (s && i === seat ? { ...s, resigned: true } : s));
  return update({ ...r, seats }, [], null, []);
}

/**
 * A player's order, checked in this order, each with its reason: `notParticipant`, a retry of the
 * last order (same seat, `seq` and action: the same answer again, nothing played twice; checked
 * before the rest because the order may have ended the turn or the battle), `notStarted`,
 * `ended`, then for an order or an undo `notYourTurn`, `stale` (`seq` is not the battle's),
 * `action` (the engine refuses it) or `undo.<block>`.
 */
export function playMatch(r: MatchRecord, user: string, req: Extract<MatchRequest, { op: 'act' | 'undo' | 'resign' }>): Checked<MatchUpdate> {
  const held = seatsOf(r, user);
  if (!held.length) return fail('notParticipant');
  const last = r.last;
  // Compared by content: the stored order comes back from the database's jsonb with its keys reordered.
  if (req.op === 'act' && last && held.includes(last.seat) && last.seq === req.seq && canonicalJson(last.action) === canonicalJson(req.action)) return update(r, [], last.reply, []);
  const state = r.state;
  if (!state) return fail('notStarted');
  if (state.winnerTeam !== null) return fail('ended');
  const rules = matchRules(r);
  if (req.op === 'resign') return resign(r, state, rules, held);
  const seat = state.current;
  if (!held.includes(seat)) return fail('notYourTurn');
  if (req.seq !== r.seq) return fail('stale');
  return req.op === 'act' ? act(r, state, rules, seat, req.action, held) : undo(r, state, rules, seat);
}

/**
 * The turn clock ran out (the server's tick calls this once the deadline passed): the army's turn
 * ends (its units simply wait); after `MISSED_TURNS_LIMIT` such turns in a row it resigns.
 * Reasons: `notStarted`, `ended`, `noLimit` (battles without a limit get reminders only).
 */
export function timeoutMatch(r: MatchRecord): Checked<MatchUpdate> {
  const state = r.state;
  if (!state) return fail('notStarted');
  if (state.winnerTeam !== null) return fail('ended');
  if (r.setup.settings.turnHours === null) return fail('noLimit');
  const seat = state.current;
  const missed = (r.seats[seat]?.missed ?? 0) + 1;
  const rules = matchRules(r);
  const p = play(r, state, rules, seat, { type: missed >= MISSED_TURNS_LIMIT ? 'resign' : 'endTurn' }, { cause: 'timeout' });
  if (!p.ok) return p;
  const seats = p.value.record.seats.map((s, i) => (s && i === seat ? { ...s, missed } : s));
  const settled = settle({ ...p.value.record, seats }, rules, p.value.steps);
  if (!settled.ok) return settled;
  return update(settled.value.record, settled.value.steps, null, noticesFor(state, settled.value.record.state ?? state, []));
}
