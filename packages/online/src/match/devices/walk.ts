import { MAX_ACTIONS, type Checked } from '../../validate.js';
import type { MatchOutcome, Seat } from '../types.js';
import type { DeviceProgress, DeviceTurn, ForcedAction, SeatPlan } from './types.js';

/**
 * The turn order of a battle between devices as the server follows it without the engine
 * (docs/MATCHES.md § 13.2): which army plays next, what a chunk may hold, who sends the next one.
 * Pure functions on the plan and the progress; the devices walk the same order with the same code.
 */

/** Forced actions a seat can have waiting (an `endTurn`, then a `resign`) plus its own turn: the most one chunk holds per army. */
export const MAX_TURNS_PER_ARMY = 3;

const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

/**
 * The army that plays after `army` on `day`, and its day: the engine's `endTurn` (a new day each
 * time the index wraps to 0, even when army 0 is out), skipping armies out of the battle.
 */
export function nextArmy(army: Seat, day: number, armies: number, out: readonly Seat[]): { army: Seat; day: number } {
  let next = army;
  let d = day;
  do {
    next = (next + 1) % armies;
    if (next === 0) d++;
  } while (out.includes(next) && next !== army);
  return { army: next, day: d };
}

/** Whether an army still takes part: not out of the battle and no resignation queued. */
export const inPlay = (p: DeviceProgress, seat: Seat): boolean => !p.out.includes(seat) && !p.forced[seat]?.includes('resign');

export const humansInPlay = (plan: SeatPlan, p: DeviceProgress): Seat[] => plan.flatMap((s, i) => (s.by === 'human' && inPlay(p, i) ? [i] : []));

/** The distinct teams that still have an army in play. */
const teamsInPlay = (plan: SeatPlan, p: DeviceProgress): number[] => [...new Set(plan.flatMap((s, i) => (inPlay(p, i) ? [s.team] : [])))];

/** The battle's progress when its last human seat is taken: army 0 on day 1, the first human in turn order must send the first chunk. */
export function startProgress(plan: SeatPlan): DeviceProgress {
  const first = plan.findIndex((s) => s.by === 'human');
  return { army: 0, day: 1, current: first, out: [], forced: plan.map(() => []), actions: 0, ended: null };
}

/** The human in play who sends the chunk after `from`'s own: the next one in turn order (`from` itself last), null when none is left. */
export function nextCurrent(plan: SeatPlan, p: DeviceProgress, from: Seat): Seat | null {
  const n = plan.length;
  for (let i = 1; i <= n; i++) {
    const seat = (from + i) % n;
    if (plan[seat]?.by === 'human' && inPlay(p, seat)) return seat;
  }
  return null;
}

/**
 * A human army's turn is forced (queued `action`: its resignation, or the `endTurn` of a turn its
 * clock ran out on). The battle ends at once, with nobody left to play it, when fewer than two teams
 * remain in play or no human does (its winner: the one team left, else nobody); otherwise, if the
 * seat was the one to send the next chunk, the next human in turn order is.
 */
export function forcePass(plan: SeatPlan, p: DeviceProgress, seat: Seat, action: ForcedAction): DeviceProgress {
  const queued: DeviceProgress = { ...p, forced: p.forced.map((q, i) => (i === seat ? [...q, action] : q)) };
  const teams = teamsInPlay(plan, queued);
  const alone = teams.length === 1 ? teams[0] : undefined;
  if (teams.length < 2 || !humansInPlay(plan, queued).length) return { ...queued, current: null, ended: { winnerTeam: alone ?? null } };
  return seat === p.current ? { ...queued, current: nextCurrent(plan, queued, seat) } : queued;
}

/** Armies a turn reports defeated: seats of the battle, each once, none already out. */
function checkOut(out: readonly Seat[], armies: number, already: readonly Seat[]): boolean {
  return out.every((s, i) => Number.isInteger(s) && s >= 0 && s < armies && !already.includes(s) && out.indexOf(s) === i);
}

/**
 * The progress once `turn` is in the log: its actions counted, the armies it defeated out (a
 * resignation puts its army out whether or not the turn lists it), its forced action taken off the
 * queue. The next army is not chosen here: the walk does it after the turn, the chunk builders too.
 */
export function settleTurn(p: DeviceProgress, turn: DeviceTurn): DeviceProgress {
  const seat = turn.seat;
  const forced = p.forced[seat]?.[0];
  const out = forced === 'resign' && !turn.out.includes(seat) ? [...p.out, ...turn.out, seat] : [...p.out, ...turn.out];
  const queues = p.forced.map((q, i) => (i === seat && forced ? q.slice(1) : q));
  return { ...p, out, forced: queues, actions: p.actions + turn.actions.length };
}

/** What walking one army turn needs besides the progress: who sends the chunk and whether its own turn was met. */
interface Walk {
  p: DeviceProgress;
  own: boolean;
}

/**
 * One army turn at the walk's next army: a forced action is the lone action (popped), a computer
 * plays anything, the sender plays its own turn once; any other human stops the chunk (`human`).
 */
function walkTurn(plan: SeatPlan, w: Walk, sender: Seat, turn: DeviceTurn): Checked<Walk> {
  const { p } = w;
  const seat = turn.seat;
  const forced = p.forced[seat]?.[0];
  let own = w.own;
  if (forced) {
    const [only] = turn.actions;
    if (turn.actions.length !== 1 || only?.type !== forced) return fail('forced');
  } else if (plan[seat]?.by === 'human') {
    if (seat !== sender || own) return fail('human');
    own = true;
  }
  if (!turn.actions.length) return fail('empty');
  if (!checkOut(turn.out, plan.length, p.out)) return fail('out');
  if (p.actions + turn.actions.length > MAX_ACTIONS) return fail('log');
  return { ok: true, value: { p: settleTurn(p, turn), own } };
}

/** Whether the chunk may stop before `p.army`: a human whose turn is not forced (the next chunk's sender). */
const stopsAt = (plan: SeatPlan, p: DeviceProgress): boolean => plan[p.army]?.by === 'human' && !p.forced[p.army]?.length;

/**
 * A chunk walked from `progress`: the new progress, or the reason it breaks the walk (`size`,
 * `order` a turn out of its place, `human` another active human, `forced`, `empty`, `out`, `log`,
 * `ended` a battle's end missing or claimed too early, `own` the sender's own turn missing (unless it was defeated before it came),
 * `incomplete` it stops before the next human). A claimed end (`ended`) stops the chunk at its last
 * turn, and is required there when only one team or no human is left in play.
 */
export function walkChunk(plan: SeatPlan, progress: DeviceProgress, sender: Seat, turns: readonly DeviceTurn[], ended: MatchOutcome | null): Checked<DeviceProgress> {
  if (!turns.length || turns.length > plan.length * MAX_TURNS_PER_ARMY) return fail('size');
  if (ended && ended.winnerTeam !== null && !plan.some((s) => s.team === ended.winnerTeam)) return fail('ended');
  let w: Walk = { p: progress, own: false };
  for (const [i, turn] of turns.entries()) {
    if (turn.seat !== w.p.army) return fail('order');
    const walked = walkTurn(plan, w, sender, turn);
    if (!walked.ok) return walked;
    w = walked.value;
    const over = new Set(plan.flatMap((s, seat) => (w.p.out.includes(seat) ? [] : [s.team]))).size < 2 || !humansInPlay(plan, w.p).length;
    const last = i === turns.length - 1;
    // The walk sees only the ends it can (one team or no human left): it must stop there and the chunk must claim it; any other end is the devices' to check.
    if (over && !(last && ended)) return fail('ended');
    if (ended && last) return { ok: true, value: { ...w.p, current: null, ended } };
    w = { ...w, p: { ...w.p, ...nextArmy(turn.seat, w.p.day, plan.length, w.p.out) } };
  }
  // A sender defeated by a turn before its own has none to play: the walk skipped it like any army out.
  if (!w.own && !w.p.out.includes(sender)) return fail('own');
  return stopsAt(plan, w.p) ? { ok: true, value: { ...w.p, current: w.p.army } } : fail('incomplete');
}
