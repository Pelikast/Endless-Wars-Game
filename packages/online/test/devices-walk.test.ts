import { describe, expect, it } from 'vitest';
import { forcePass, inPlay, nextArmy, nextCurrent, startProgress, walkChunk, type DeviceProgress } from '../src/index.js';
import { END, ok, planOf, reason, turn } from './devices-games.js';

/** The turn order the server follows without the engine (docs/MATCHES.md § 13.2). */

const RESIGN = { type: 'resign' } as const;

describe('nextArmy', () => {
  it('passes to the next army and counts a day each time the index wraps to 0', () => {
    expect(nextArmy(0, 1, 3, [])).toEqual({ army: 1, day: 1 });
    expect(nextArmy(2, 1, 3, [])).toEqual({ army: 0, day: 2 });
  });

  it('skips armies that are out, and counts the day even when army 0 is out', () => {
    expect(nextArmy(2, 1, 3, [0])).toEqual({ army: 1, day: 2 });
    expect(nextArmy(0, 4, 4, [1, 2])).toEqual({ army: 3, day: 4 });
    expect(nextArmy(1, 1, 4, [2, 3, 0])).toEqual({ army: 1, day: 2 });
  });
});

describe('startProgress', () => {
  it('starts at army 0 on day 1, the first human in turn order to send the first chunk', () => {
    expect(startProgress(planOf('C1', 'H0', 'H1'))).toEqual({ army: 0, day: 1, current: 1, out: [], forced: [[], [], []], actions: 0, ended: null });
    expect(startProgress(planOf('H0', 'C1', 'H1')).current).toBe(0);
  });
});

describe('walkChunk', () => {
  const walk = (plan: ReturnType<typeof planOf>, p: DeviceProgress, sender: number, turns: ReturnType<typeof turn>[], ended = null as { winnerTeam: number | null } | null) => walkChunk(plan, p, sender, turns, ended);

  it('does not require the sender\'s own turn when a turn before it defeated the sender: the walk skips it and goes on to the next human', () => {
    const plan = planOf('C0', 'H1', 'H2');
    const p = startProgress(plan);
    expect(ok(walk(plan, p, 1, [turn(0, [1])]))).toMatchObject({ army: 2, day: 1, current: 2, out: [1] });
    expect(reason(walk(plan, p, 1, [turn(0, [2])]))).toBe('own');
    expect(reason(walk(plan, p, 1, [turn(0, [1]), turn(2)]))).toBe('human');
    expect(reason(walk(plan, p, 1, [turn(0, [1]), turn(2), turn(0)]))).toBe('human');
    expect(reason(walk(planOf('C0', 'H1', 'C2', 'H3'), startProgress(planOf('C0', 'H1', 'C2', 'H3')), 1, [turn(0, [1])]))).toBe('incomplete');
  });

  it('accepts a claimed end on the last turn of a chunk of several, and refuses a turn after the one that ended it', () => {
    const plan = planOf('C0', 'H1', 'H2');
    const p = startProgress(plan);
    const first = ok(walk(plan, p, 1, [turn(0), turn(1)]));
    expect(ok(walk(plan, first, 2, [turn(2), turn(0)], { winnerTeam: 0 }))).toMatchObject({ current: null, ended: { winnerTeam: 0 } });
    const down = { ...first, out: [1] };
    expect(ok(walk(plan, down, 2, [turn(2), turn(0, [2])], { winnerTeam: 0 }))).toMatchObject({ ended: { winnerTeam: 0 } });
    expect(reason(walk(plan, down, 2, [turn(2, [0]), turn(0)], { winnerTeam: 2 }))).toBe('ended');
    expect(reason(walk(plan, down, 2, [turn(2), turn(0, [2])]))).toBe('ended');
  });

  it('starts a chunk with the computer armies before the first human, whatever their order', () => {
    const plan = planOf('C1', 'H0', 'H1');
    const p = startProgress(plan);
    const next = ok(walk(plan, p, 1, [turn(0), turn(1)]));
    expect(next).toMatchObject({ army: 2, day: 1, current: 2, actions: 2 });
    expect(reason(walk(plan, p, 1, [turn(1)]))).toBe('order');
    expect(reason(walk(plan, p, 1, [turn(0)]))).toBe('own');
  });

  it('plays the computer armies after the sender up to the next human, and counts days at the wrap', () => {
    const plan = planOf('H0', 'H1', 'C0', 'C1');
    let p = ok(walk(plan, startProgress(plan), 0, [turn(0)]));
    expect(p).toMatchObject({ army: 1, day: 1, current: 1 });
    p = ok(walk(plan, p, 1, [turn(1), turn(2), turn(3)]));
    expect(p).toMatchObject({ army: 0, day: 2, current: 0, actions: 4 });
    // The sender must play the computers after its own turn: stopping short is refused.
    expect(reason(walk(plan, { ...p, army: 1, day: 1, current: 1 }, 1, [turn(1), turn(2)]))).toBe('incomplete');
  });

  it('refuses a chunk that skips the sender, includes another active human, or runs past a stop', () => {
    const plan = planOf('H0', 'H1', 'H0');
    const p = startProgress(plan);
    expect(reason(walk(plan, p, 0, []))).toBe('size');
    expect(reason(walk(plan, p, 0, [turn(1)]))).toBe('order');
    expect(reason(walk(plan, p, 0, [turn(0), turn(1)]))).toBe('human');
    expect(reason(walk(plan, p, 0, Array.from({ length: 10 }, () => turn(0))))).toBe('size');
  });

  it('refuses a second turn of the sender in the same chunk', () => {
    const plan = planOf('H0', 'C1', 'H1');
    const p = { ...startProgress(plan), out: [2], current: 0 };
    // Army 2 is out, so after C1 the order wraps to army 0 again: the sender's second turn.
    expect(reason(walk(plan, p, 0, [turn(0), turn(1), turn(0)]))).toBe('human');
    expect(ok(walk(plan, p, 0, [turn(0), turn(1)]))).toMatchObject({ army: 0, day: 2, current: 0 });
  });

  it('skips an army defeated in the middle of a chunk afterwards, and refuses its turn', () => {
    const plan = planOf('H0', 'C1', 'H1', 'C0');
    const p = startProgress(plan);
    // C1 defeats H1 (army 2): the chunk goes on with army 3, then wraps to army 0.
    const next = ok(walk(plan, p, 0, [turn(0), turn(1, [2]), turn(3)]));
    expect(next).toMatchObject({ army: 0, day: 2, current: 0, out: [2] });
    expect(reason(walk(plan, p, 0, [turn(0), turn(1, [2]), turn(2)]))).toBe('order');
    // An army already out cannot be defeated again, nor a seat that does not exist.
    expect(reason(walk(plan, next, 0, [turn(0, [2])]))).toBe('out');
    expect(reason(walk(plan, p, 0, [turn(0, [7])]))).toBe('out');
    expect(reason(walk(plan, p, 0, [turn(0, [1, 1])]))).toBe('out');
  });

  it('plays a forced turn as its lone action, popped from the queue', () => {
    const plan = planOf('H0', 'H1', 'C0');
    const timedOut = forcePass(plan, startProgress(plan), 0, 'endTurn');
    expect(timedOut).toMatchObject({ current: 1, forced: [['endTurn'], [], []] });
    const p = ok(walk(plan, timedOut, 1, [turn(0), turn(1), turn(2)]));
    expect(p).toMatchObject({ army: 0, day: 2, current: 0, forced: [[], [], []] });
    expect(reason(walk(plan, timedOut, 1, [turn(0, [], [END, END]), turn(1)]))).toBe('forced');
    expect(reason(walk(plan, timedOut, 1, [turn(0, [], [RESIGN]), turn(1)]))).toBe('forced');
    expect(reason(walk(plan, timedOut, 1, [turn(1)]))).toBe('order');
  });


  it('claims an end: the chunk stops at the turn that ended it', () => {
    const plan = planOf('H0', 'H1', 'C0');
    const p = startProgress(plan);
    // H0 defeats H1: only team 0 is left, so the chunk must claim it and stop there.
    expect(reason(walk(plan, p, 0, [turn(0, [1])]))).toBe('ended');
    const done = ok(walk(plan, p, 0, [turn(0, [1])], { winnerTeam: 0 }));
    expect(done).toMatchObject({ current: null, ended: { winnerTeam: 0 }, out: [1] });
    expect(reason(walk(plan, p, 0, [turn(0, [1]), turn(2)], { winnerTeam: 0 }))).toBe('ended');
    // A winner that is not on the plan is refused, a draw is a claim like another.
    expect(reason(walk(plan, p, 0, [turn(0, [1])], { winnerTeam: 3 }))).toBe('ended');
    expect(reason(walk(plan, p, 0, [turn(0, [1])], { winnerTeam: null }))).toBe('ok');
    // The end may be claimed without the sender's own turn: a computer turn before it ended the battle.
    const cfirst = planOf('C0', 'H0', 'H1');
    expect(ok(walk(cfirst, startProgress(cfirst), 1, [turn(0, [1, 2])], { winnerTeam: 0 }))).toMatchObject({ ended: { winnerTeam: 0 } });
  });

  it('refuses a chunk after which no human is left in play unless it claims the end', () => {
    const plan = planOf('H0', 'H1', 'C0', 'C1');
    const p = startProgress(plan);
    expect(reason(walk(plan, p, 0, [turn(0, [0, 1])]))).toBe('ended');
    expect(ok(walk(plan, p, 0, [turn(0, [0, 1])], { winnerTeam: null }))).toMatchObject({ current: null, ended: { winnerTeam: null } });
  });

  it('bounds the actions of the battle', () => {
    const plan = planOf('H0', 'H1');
    const p = { ...startProgress(plan), actions: 19_999 };
    expect(reason(walk(plan, p, 0, [turn(0, [], [END, END])]))).toBe('log');
    expect(reason(walk(plan, p, 0, [turn(0)]))).toBe('ok');
    expect(reason(walk(plan, startProgress(plan), 0, [turn(0, [], [])]))).toBe('empty');
  });
});

describe('walkChunk with forced resignations', () => {
  it('puts an army out when its forced resignation is played, and skips it afterwards', () => {
    const plan = planOf('H0', 'H1', 'H2', 'C0');
    const queued = forcePass(plan, startProgress(plan), 2, 'resign');
    const afterOwn = ok(walkChunk(plan, queued, 0, [turn(0)], null));
    expect(afterOwn).toMatchObject({ army: 1, current: 1 });
    // H1's chunk: its own turn, H2's resignation (lone action), the computer, then H0's turn stops it.
    const next = ok(walkChunk(plan, afterOwn, 1, [turn(1), turn(2, [], [RESIGN]), turn(3)], null));
    expect(next).toMatchObject({ army: 0, day: 2, current: 0, out: [2], forced: [[], [], [], []] });
    // From now on army 2 is skipped: day 2 goes 0, 1, 3, 0.
    expect(nextArmy(1, 2, 4, next.out)).toEqual({ army: 3, day: 2 });
  });
});

describe('forcePass and nextCurrent', () => {
  it('passes to the next human in turn order, the seat itself last, and counts an army with a resignation queued as out of play', () => {
    const plan = planOf('H0', 'C1', 'H1', 'H0');
    const p = startProgress(plan);
    expect(nextCurrent(plan, p, 0)).toBe(2);
    expect(nextCurrent(plan, p, 3)).toBe(0);
    const resigned = forcePass(plan, p, 2, 'resign');
    expect(inPlay(resigned, 2)).toBe(false);
    expect(nextCurrent(plan, resigned, 0)).toBe(3);
  });

  it('keeps the queue in order and leaves current alone for a seat that is not current', () => {
    const plan = planOf('H0', 'H1', 'H2', 'C1');
    let p = startProgress(plan);
    p = forcePass(plan, p, 2, 'resign');
    expect(p).toMatchObject({ current: 0, forced: [[], [], ['resign'], []], ended: null });
    p = forcePass(plan, p, 0, 'endTurn');
    expect(p).toMatchObject({ current: 1, forced: [['endTurn'], [], ['resign'], []] });
    p = forcePass(plan, p, 1, 'endTurn');
    // Only army 0 is left to send the chunk: it comes back to it.
    expect(p.current).toBe(0);
  });

  it('ends the battle at once when fewer than two teams are in play, or no human is', () => {
    const duel = planOf('H0', 'H1');
    expect(forcePass(duel, startProgress(duel), 0, 'resign')).toMatchObject({ current: null, ended: { winnerTeam: 1 } });
    const both = planOf('H0', 'H1', 'C0', 'C1');
    const first = forcePass(both, startProgress(both), 1, 'resign');
    expect(first).toMatchObject({ current: 0, ended: null });
    // No human left, but two computer teams: nobody wins.
    expect(forcePass(both, first, 0, 'resign')).toMatchObject({ current: null, ended: { winnerTeam: null } });
  });
});
