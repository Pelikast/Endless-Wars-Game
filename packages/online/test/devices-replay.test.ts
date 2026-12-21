import { describe, expect, it } from 'vitest';
import type { Action, MapDef } from '@awm/engine';
import { canonicalJson, replayDevices, sha256Hex, startGame, type DeviceEntry, type DeviceTurn } from '../src/index.js';
import { END, planOf } from './devices-games.js';
import { buildChunk, humanTurn, islandWith, resignAt, sendChunk, startBattle, timeOut, type Battle } from './devices-replay-games.js';

/** The log of a battle between devices replayed and checked (docs/MATCHES.md § 13.4). */

const hash = (state: unknown) => sha256Hex(canonicalJson(state));
const RESIGN = { type: 'resign' } as const;

/** Plays `chunks` chunks, each human doing `moves` actions then ending its turn. */
function playChunks(b: Battle, chunks: number, moves = 1): Battle {
  let battle = b;
  for (let i = 0; i < chunks && !battle.record.progress?.ended; i++) battle = sendChunk(battle, humanTurn(moves));
  return battle;
}

const replay = (b: Battle, entries: readonly DeviceEntry[] = b.log) => replayDevices(b.setup, b.record.setup.plan, entries);
const refusal = (b: Battle, entries: readonly DeviceEntry[]) => {
  const r = replay(b, entries);
  if (r.ok) throw new Error('replayed');
  return `${r.seq}:${r.reason}`;
};
/** A copy of the log whose entry `i` (0-based) is changed by `edit`. */
const edited = (b: Battle, i: number, edit: (e: DeviceEntry & { kind: 'turn' }) => void): DeviceEntry[] => {
  const log = structuredClone(b.log);
  edit(log[i] as DeviceEntry & { kind: 'turn' });
  return log;
};
const turnsOf = (e: DeviceEntry): DeviceTurn[] => (e.kind === 'turn' ? e.turns : []);

describe('chunks built from the replayed state', () => {
  it('plays 2 humans and a computer first in seat order to the end of the battle: each chunk walked, the log replayed to the same state', async () => {
    const b = playChunks(startBattle(planOf('C0', 'H1', 'H2'), islandWith(3, { dayLimit: 3 })), 20);
    expect(b.record.progress?.ended).not.toBeNull();
    expect(b.pos.state.winnerTeam).toBe(b.record.progress!.ended!.winnerTeam);
    expect(b.log[0]).toMatchObject({ kind: 'turn', seat: 1 });
    // The first chunk starts with the computer's turn, then the sender's own.
    expect(turnsOf(b.log[0]!).map((t) => t.seat)).toEqual([0, 1]);
    const r = replay(b);
    if (!r.ok) throw new Error(`${r.seq}:${r.reason}:${r.detail}`);
    expect(r.seq).toBe(b.log.length);
    expect(await hash(r.state)).toBe(await hash(b.pos.state));
    expect(r.progress).toEqual(b.record.progress);
  });

  it('plays five armies, Black Hole the fifth, three people and two computers: each chunk walked, the log replayed to the same state', async () => {
    const b = playChunks(startBattle(planOf('H0', 'C1', 'H2', 'C3', 'H4'), islandWith(5, { dayLimit: 3 })), 20, 2);
    expect(b.pos.state.players.map((p) => p.army)).toEqual(['orangeStar', 'blueMoon', 'greenEarth', 'yellowComet', 'blackHole']);
    expect(b.record.progress?.ended).not.toBeNull();
    expect(turnsOf(b.log[0]!).map((t) => t.seat)).toEqual([0, 1]);
    expect(b.log.some((e) => turnsOf(e).some((t) => t.seat === 4))).toBe(true);
    const r = replay(b);
    if (!r.ok) throw new Error(`${r.seq}:${r.reason}:${r.detail}`);
    expect(await hash(r.state)).toBe(await hash(b.pos.state));
    expect(r.progress).toEqual(b.record.progress);
  });

  it('plays 2 humans and 2 computers between them, a few legal moves each turn', async () => {
    const b = playChunks(startBattle(planOf('H0', 'C1', 'H2', 'C3')), 5, 3);
    expect(b.log).toHaveLength(5);
    expect(turnsOf(b.log[0]!).map((t) => t.seat)).toEqual([0, 1]);
    expect(turnsOf(b.log[1]!).map((t) => t.seat)).toEqual([2, 3]);
    const r = replay(b);
    if (!r.ok) throw new Error(`${r.seq}:${r.reason}:${r.detail}`);
    expect(await hash(r.state)).toBe(await hash(b.pos.state));
    expect(r.progress).toEqual(b.record.progress);
    expect(r.state.day).toBeGreaterThan(1);
  });

  it('is deterministic: the same log replayed twice gives the same state', async () => {
    const b = playChunks(startBattle(planOf('C0', 'H1', 'H2')), 4, 2);
    const [x, y] = [replay(b), replay(b)];
    if (!x.ok || !y.ok) throw new Error('refused');
    expect(await hash(x.state)).toBe(await hash(y.state));
  });

  it('carries a timeout and a resignation as forced turns inside the next chunks', async () => {
    let b = startBattle(planOf('H0', 'C1', 'H2'));
    b = sendChunk(b, humanTurn(1));
    // Seat 2's clock runs out: its endTurn is the first turn of seat 0's chunk, which goes on with seat 0's own turn.
    b = timeOut(b);
    expect(b.log.at(-1)).toMatchObject({ kind: 'timeout', seat: 2, action: 'endTurn' });
    expect(b.record.progress).toMatchObject({ current: 0, army: 2 });
    b = sendChunk(b, humanTurn(1));
    expect(turnsOf(b.log.at(-1)!)).toEqual([expect.objectContaining({ seat: 2, actions: [END], out: [] }), expect.objectContaining({ seat: 0 }), expect.objectContaining({ seat: 1 })]);
    // Seat 2 resigns out of turn: the resignation is its next turn, played with the chunk of seat 0.
    b = resignAt(b, 2);
    b = sendChunk(b, humanTurn(1));
    expect(turnsOf(b.log.at(-1)!)[0]).toEqual({ seat: 2, actions: [RESIGN], out: [2] });
    expect(b.pos.state.players[2]?.defeated).toBe(true);
    const r = replay(b);
    if (!r.ok) throw new Error(`${r.seq}:${r.reason}:${r.detail}`);
    expect(await hash(r.state)).toBe(await hash(b.pos.state));
    expect(r.progress).toEqual(b.record.progress);
  });

  it('ends at once, for nobody, when the last human resigns while two computer teams remain', () => {
    let b = playChunks(startBattle(planOf('H0', 'H1', 'C2', 'C3')), 1);
    b = resignAt(b, 1);
    b = resignAt(b, 0);
    expect(b.record.progress?.ended).toEqual({ winnerTeam: null });
    const r = replay(b);
    expect(r.ok && r.progress.ended).toEqual({ winnerTeam: null });
    expect(refusal(b, [...b.log, { seq: b.log.length + 1, seat: 2, kind: 'resign' }])).toBe(`${b.log.length + 1}:ended`);
  });

  it('goes on with one human left against the computer', () => {
    let b = playChunks(startBattle(planOf('H0', 'C1', 'H2')), 2);
    b = resignAt(b, 2);
    b = sendChunk(b, humanTurn(0));
    const r = replay(b);
    expect(r.ok).toBe(true);
    expect(b.record.progress?.ended).toBeNull();
  });
});

describe('a sender defeated before its own turn', () => {
  /** Seat 1's only unit, with one HP left, stands next to the computer's tank, the only target in reach: the computer's first turn routs it. */
  const doomed = (): Battle => {
    const map = islandWith(3);
    map.units = [
      { type: 'infantry', owner: 0, x: 2, y: 4 },
      { type: 'tank', owner: 0, x: 4, y: 3 },
      { type: 'infantry', owner: 1, x: 5, y: 3, hp: 1 },
    ];
    return startBattle(planOf('C0', 'H1', 'H2'), map);
  };

  it('has no turn of its own: the chunk is the turns pending before it, up to the next human, and the replay accepts it', async () => {
    const b = doomed();
    const chunk = buildChunk(b, humanTurn(1));
    expect(chunk.turns.map((t) => [t.seat, t.out])).toEqual([[0, [1]]]);
    expect(chunk.pos.progress).toMatchObject({ army: 2, current: 2, out: [1] });
    const sent = sendChunk(b, humanTurn(1));
    expect(sent.record.progress).toMatchObject({ army: 2, current: 2, out: [1] });
    // The next human plays on, the defeated army's turn skipped, and the whole log replays to the builder's state.
    const next = playChunks(sent, 5);
    expect(next.log).toHaveLength(3);
    expect(turnsOf(next.log[1]!).map((t) => t.seat)).toEqual([2, 0]);
    // The computer then routs the last human right after its own turn: the same chunk carries the end.
    expect(turnsOf(next.log[2]!).map((t) => [t.seat, t.out])).toEqual([[2, []], [0, [2]]]);
    expect(next.log[2]).toMatchObject({ ended: { winnerTeam: 0 } });
    const r = replay(next);
    if (!r.ok) throw new Error(`${r.seq}:${r.reason}:${r.detail}`);
    expect(await hash(r.state)).toBe(await hash(next.pos.state));
    expect(r.progress).toEqual(next.record.progress);
  });

  it('is refused by the replay when the turn that should have defeated the sender is not the engine\'s', () => {
    const b = sendChunk(doomed(), humanTurn(1));
    expect(refusal(b, edited(b, 0, (e) => (e.turns[0]!.out = [])))).toBe('1:own');
  });
});

describe('replayDevices from a checkpoint', () => {
  it('equals the replay of the whole log, and leaves the checkpoint untouched', async () => {
    const b = playChunks(startBattle(planOf('C0', 'H1', 'H2')), 5, 2);
    const full = replay(b);
    const head = replay(b, b.log.slice(0, 3));
    if (!full.ok || !head.ok) throw new Error('refused');
    const frozen = canonicalJson(head);
    const tail = replayDevices(b.setup, b.record.setup.plan, b.log.slice(3), head);
    if (!tail.ok) throw new Error(`${tail.seq}:${tail.reason}`);
    expect(await hash(tail.state)).toBe(await hash(full.state));
    expect(tail.progress).toEqual(full.progress);
    expect(tail.seq).toBe(full.seq);
    expect(canonicalJson(head)).toBe(frozen);
  });

  it('returns the checkpoint\'s own position for an empty log, and refuses entries that do not follow it', () => {
    const b = playChunks(startBattle(planOf('C0', 'H1', 'H2')), 4);
    const head = replay(b, b.log.slice(0, 2));
    if (!head.ok) throw new Error('refused');
    expect(replayDevices(b.setup, b.record.setup.plan, [], head)).toMatchObject({ ok: true, seq: 2 });
    expect(replayDevices(b.setup, b.record.setup.plan, b.log.slice(0, 2), head)).toMatchObject({ ok: false, seq: 1, reason: 'gap' });
    expect(replayDevices(b.setup, b.record.setup.plan, b.log.slice(3), head)).toMatchObject({ ok: false, reason: 'gap' });
  });
});

describe('replayDevices refusals', () => {
  const battle = () => playChunks(startBattle(planOf('C0', 'H1', 'H2')), 3, 2);

  it('refuses a computer action that is not the AI\'s', () => {
    const b = battle();
    expect(refusal(b, edited(b, 0, (e) => (e.turns[0]!.actions = [END])))).toBe('1:aiMismatch');
    expect(refusal(b, edited(b, 1, (e) => (e.turns.at(-1)!.actions.reverse())))).toMatch(/^2:/);
  });

  it('refuses an illegal human action', () => {
    const b = battle();
    expect(refusal(b, edited(b, 0, (e) => (e.turns[1]!.actions = [{ type: 'build', x: 0, y: 0, unitType: 'tank' }, END])))).toBe('1:illegal');
    expect(refusal(b, edited(b, 0, (e) => (e.turns[1]!.actions = [{ type: 'move', unit: 99, path: [[1, 1]], then: { type: 'wait' } }, END])))).toBe('1:illegal');
    expect(refusal(b, edited(b, 0, (e) => (e.turns[1]!.actions = [{ type: 'move', unit: 1 } as never, END])))).toBe('1:illegal');
  });

  it('refuses a human move that saw through the fog', () => {
    // A move whose path runs into an enemy ends in a Wait: any other follow-up was chosen knowing what the fog hides.
    const map: MapDef = islandWith(2);
    map.units = [
      { type: 'infantry', owner: 0, x: 2, y: 4 },
      { type: 'infantry', owner: 1, x: 3, y: 4 },
    ];
    const b = startBattle(planOf('H0', 'H1'), map, { fog: true, funds: 1000, turnHours: 24 });
    const mine = b.pos.state.units.find((u) => u.owner === 0)!.id;
    const bad: Action = { type: 'move', unit: mine, path: [[3, 4]], then: { type: 'capture' } };
    const chunk = buildChunk(b, () => [END]);
    const log: DeviceEntry[] = [{ seq: 1, seat: 0, kind: 'turn', turns: [{ seat: 0, actions: [bad, END], out: [] }], ended: null }];
    expect(chunk.turns).toHaveLength(1);
    expect(refusal(b, log)).toBe('1:fog');
  });

  it('refuses a turn with the wrong seat, and a chunk the walk refuses', () => {
    const b = battle();
    expect(refusal(b, edited(b, 0, (e) => (e.turns[1]!.seat = 2)))).toBe('1:order');
    expect(refusal(b, edited(b, 0, (e) => (e.turns = e.turns.slice(1))))).toBe('1:order');
    expect(refusal(b, edited(b, 1, (e) => (e.seat = 1)))).toBe('2:sender');
  });

  it('refuses actions after the turn passed and a turn that did not pass', () => {
    const b = battle();
    expect(refusal(b, edited(b, 0, (e) => e.turns[1]!.actions.push(END)))).toBe('1:late');
    expect(refusal(b, edited(b, 0, (e) => e.turns[0]!.actions.push(END)))).toBe('1:late');
    expect(refusal(b, edited(b, 0, (e) => e.turns[1]!.actions.pop()))).toBe('1:unfinished');
  });

  it('refuses an `out` that is not exactly the armies the turn defeated', () => {
    const b = battle();
    expect(refusal(b, edited(b, 0, (e) => (e.turns[1]!.out = [1])))).toBe('1:out');
    let r = playChunks(startBattle(planOf('H0', 'C1', 'H2')), 1);
    r = resignAt(r, 2);
    r = sendChunk(r, humanTurn(0));
    const at = r.log.length - 1;
    expect(replay(r).ok).toBe(true);
    expect(refusal(r, edited(r, at, (e) => (e.turns[0]!.out = [])))).toBe(`${r.log.length}:out`);
  });

  it('refuses a claimed end that is not the engine\'s, and a missing one', () => {
    const b = battle();
    expect(refusal(b, edited(b, 0, (e) => (e.ended = { winnerTeam: 1 })))).toBe('1:ended');
    expect(refusal(b, edited(b, 0, (e) => (e.ended = { winnerTeam: null })))).toBe('1:ended');
    const done = playChunks(startBattle(planOf('C0', 'H1', 'H2'), islandWith(3, { dayLimit: 2 })), 20);
    expect(done.record.progress?.ended).not.toBeNull();
    const last = done.log.length - 1;
    const winner = done.record.progress!.ended!.winnerTeam;
    // The walk itself refuses a chunk that stops short of the next human, or claims a team that is not in the battle.
    expect(refusal(done, edited(done, last, (e) => (e.ended = null)))).toBe(`${done.log.length}:incomplete`);
    expect(refusal(done, edited(done, last, (e) => (e.ended = { winnerTeam: 9 })))).toBe(`${done.log.length}:ended`);
    expect(refusal(done, edited(done, last, (e) => (e.ended = { winnerTeam: winner === 0 ? 1 : 0 })))).toBe(`${done.log.length}:ended`);
  });

  it('refuses a log with a gap, or that goes on after the end', () => {
    const b = battle();
    expect(refusal(b, b.log.slice(1))).toBe('2:gap');
    expect(refusal(b, [b.log[0]!, b.log[2]!])).toBe('3:gap');
    const done = playChunks(startBattle(planOf('C0', 'H1', 'H2'), islandWith(3, { dayLimit: 2 })), 20);
    expect(refusal(done, [...done.log, { ...done.log[0]!, seq: done.log.length + 1 }])).toBe(`${done.log.length + 1}:ended`);
  });

  it('refuses a resignation or a timeout of a seat that cannot have them, and an unknown entry', () => {
    const b = playChunks(startBattle(planOf('C0', 'H1', 'H2')), 1);
    const seq = b.log.length + 1;
    expect(refusal(b, [...b.log, { seq, seat: 0, kind: 'resign' }])).toBe(`${seq}:seat`);
    expect(refusal(b, [...b.log, { seq, seat: 1, kind: 'timeout', action: 'endTurn' }])).toBe(`${seq}:seat`);
    expect(refusal(b, [...b.log, { seq, seat: 2, kind: 'timeout', action: 'timeUp' as never }])).toBe(`${seq}:entry`);
    expect(refusal(b, [...b.log, { seq, seat: 2, kind: 'strike' } as never])).toBe(`${seq}:entry`);
    expect(refusal(b, [...b.log, { seq, seat: 2, kind: 'turn' } as never])).toBe(`${seq}:entry`);
  });

  it('refuses a battle past its day limit, a plan that is not the map\'s, and a setup the engine refuses', () => {
    const b = playChunks(startBattle(planOf('H0', 'H1')), 1);
    const late = structuredClone(b.pos);
    late.state.day = 99;
    late.progress = { ...late.progress, day: 99 };
    const next = buildChunk({ ...b, pos: late }, humanTurn(0));
    const entry: DeviceEntry = { seq: late.seq + 1, seat: 1, kind: 'turn', turns: next.turns, ended: null };
    expect(replayDevices(b.setup, b.record.setup.plan, [entry], late)).toMatchObject({ ok: false, seq: 2, reason: 'days' });
    expect(replayDevices(b.setup, planOf('H0', 'H1', 'C2'), [])).toMatchObject({ ok: false, reason: 'setup' });
    expect(replayDevices({ ...b.setup, base: 'nope' as never }, b.record.setup.plan, [])).toMatchObject({ ok: false, reason: 'setup' });
    expect(startGame(b.setup).state.players).toHaveLength(2);
  });
});
