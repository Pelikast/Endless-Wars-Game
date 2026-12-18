import { describe, expect, it } from 'vitest';
import type { GameId, MapDef } from '@awm/engine';
import { AI_REVISION } from '@awm/ai';
import type { DeviceRecord, DeviceRecordSource, DeviceTurn, DeviceUpdate } from '../src/index.js';
import { createDevicesMatch, devicesJoinRefusal, devicesPreview, joinDevicesMatch, resignDevices, submitDevicesTurn, timeoutDevices } from '../src/server.js';
import { DEMO_MAPS } from './match-games.js';
import { DEVICE_MATCH, END, FINGERPRINT, SETTINGS, ok, planOf, reason, startedDevices, turn, userAt } from './devices-games.js';

/** Battles between devices from creation to the end (docs/MATCHES.md § 13.3): seats, chunks, retries, resignations, the clock. */

const DRAW = { id: DEVICE_MATCH, seed: 5, inviteHash: 'h' };
const island = (): MapDef => structuredClone(DEMO_MAPS.island!);
const RESIGN = { type: 'resign' } as const;

/** The player at `seat` sends a chunk at the battle's `seq`. */
const send = (r: DeviceRecord, seat: number, turns: DeviceTurn[], ended: { winnerTeam: number | null } | null = null, seq = r.seq) =>
  submitDevicesTurn(r, userAt(seat), { op: 'turn', match: r.id, seq, turns, ended });
const sent = (r: DeviceRecord, seat: number, turns: DeviceTurn[], ended: { winnerTeam: number | null } | null = null): DeviceUpdate => ok(send(r, seat, turns, ended));
const tell = (u: DeviceUpdate) => u.notify.map((n) => `${n.kind}:${n.seat}`);

describe('createDevicesMatch', () => {
  const plan = planOf('H0', 'C1', 'H1');
  const base = { source: { rom: FINGERPRINT } as DeviceRecordSource, plan, seat: 2, base: 'aw2' as GameId, armies: ['orangeStar', 'blueMoon', 'greenEarth'] as string[] | undefined, co: 'aw2:andy' as string | null, tagCo: null as string | null };
  const make = (patch: Partial<typeof base> = {}) => {
    const a = { ...base, ...patch };
    return createDevicesMatch(DRAW, 'ann', a.source, a.plan, a.seat, SETTINGS, a.base, a.armies, a.co, a.tagCo);
  };

  it('keeps the plan, the armies, the seed and the computer\'s revision, the creator in the seat they chose', () => {
    const r = ok(make());
    expect(r).toMatchObject({ id: DEVICE_MATCH, mapId: null, seq: 0, progress: null, last: null, inviteHash: 'h' });
    expect(r.setup).toMatchObject({ source: { rom: FINGERPRINT }, plan, base: 'aw2', armies: ['orangeStar', 'blueMoon', 'greenEarth'], seed: 5, aiRevision: AI_REVISION });
    expect(r.seats).toEqual([null, null, { user: 'ann', co: 'aw2:andy', tagCo: null, missed: 0, resigned: false }]);
  });

  it('reads the armies of a shared map and keeps its id', () => {
    const duel = planOf('H0', 'H1');
    const r = ok(createDevicesMatch(DRAW, 'ann', { mapId: DEVICE_MATCH, map: island() }, duel, 0, SETTINGS, 'awds', undefined, 'awds:sami', null));
    expect(r).toMatchObject({ mapId: DEVICE_MATCH, setup: { armies: ['orangeStar', 'blueMoon'], base: 'awds' } });
    expect(ok(createDevicesMatch(DRAW, 'ann', { mapId: null, map: island() }, duel, 1, SETTINGS, 'aw2', undefined, null, null)).mapId).toBeNull();
  });

  it('refuses with its reason', () => {
    expect(reason(make({ armies: undefined }))).toBe('armies');
    expect(reason(make({ armies: ['orangeStar', 'blueMoon'] }))).toBe('plan');
    expect(reason(make({ seat: 1 }))).toBe('seat');
    expect(reason(make({ seat: 5 }))).toBe('seat');
    expect(reason(make({ base: 'awds' }))).toBe('base');
    expect(reason(make({ co: 'aw2:nobody' }))).toBe('co');
    expect(reason(make({ tagCo: 'aw2:nobody' }))).toBe('co');
    expect(reason(make({ plan: [{ by: 'human', team: 0 }, { by: 'computer', team: 1, co: 'aw2:nobody' }, { by: 'human', team: 1 }] }))).toBe('co');
  });
});

describe('devicesPreview', () => {
  it('tells the kind, the fingerprint and the plan, with the seats as human seats', () => {
    const plan = planOf('H0', 'C1', 'H1');
    const r = ok(createDevicesMatch(DRAW, 'ann', { rom: FINGERPRINT }, plan, 0, SETTINGS, 'aw2', ['orangeStar', 'blueMoon', 'greenEarth'], null, null));
    expect(devicesPreview(r, 'Ann')).toEqual({ mapName: '', base: 'aw2', creator: 'Ann', taken: 1, seats: 2, kind: 'devices', fingerprint: FINGERPRINT, plan });
    const shared = ok(createDevicesMatch(DRAW, 'ann', { mapId: null, map: island() }, planOf('H0', 'H1'), 0, SETTINGS, 'aw2', undefined, null, null));
    const preview = devicesPreview(shared, null);
    expect(preview).toMatchObject({ mapName: 'island', creator: null, kind: 'devices' });
    expect('fingerprint' in preview).toBe(false);
  });
});

describe('joinDevicesMatch', () => {
  const plan = planOf('C0', 'H0', 'H1', 'H0');
  const open = () => ok(createDevicesMatch(DRAW, 'ann', { rom: FINGERPRINT }, plan, 1, SETTINGS, 'aw2', ['orangeStar', 'blueMoon', 'greenEarth', 'yellowComet'], null, null));

  it('takes the first free human seat, tells the seats already taken, and starts when the last one is taken', () => {
    const first = ok(joinDevicesMatch(open(), 'bob', 'aw2:andy', null, FINGERPRINT));
    expect(first.record.seats.map((s) => s?.user ?? null)).toEqual([null, 'ann', 'bob', null]);
    expect(first.record.seats[2]).toMatchObject({ co: 'aw2:andy' });
    expect(first.record.progress).toBeNull();
    expect(tell(first)).toEqual(['joined:1']);
    const last = ok(joinDevicesMatch(first.record, 'cat', null, null, FINGERPRINT));
    expect(last.record.seats.map((s) => s?.user ?? null)).toEqual([null, 'ann', 'bob', 'cat']);
    // The computer plays army 0 before the first human, whose chunk starts with it.
    expect(last.record.progress).toEqual({ army: 0, day: 1, current: 1, out: [], forced: [[], [], [], []], actions: 0, ended: null });
    expect(tell(last)).toEqual(['joined:1', 'joined:2', 'turn:1']);
    expect(last.entry).toBeNull();
    expect(last.record.seq).toBe(0);
  });

  it('refuses with its reason', () => {
    const r = open();
    expect(reason(joinDevicesMatch(r, 'ann', null, null, FINGERPRINT))).toBe('joined');
    expect(reason(joinDevicesMatch(r, 'bob', null, null, null))).toBe('fingerprint');
    expect(reason(joinDevicesMatch(r, 'bob', null, null, undefined))).toBe('fingerprint');
    expect(reason(joinDevicesMatch(r, 'bob', null, null, { ...FINGERPRINT, hash: 'b'.repeat(64) }))).toBe('fingerprint');
    expect(reason(joinDevicesMatch(r, 'bob', 'aw2:nobody', null, FINGERPRINT))).toBe('co');
    expect(reason(joinDevicesMatch(startedDevices(plan), 'dan', null, null, FINGERPRINT))).toBe('started');
  });

  it('says why a seat cannot be taken, as peek asks before the CO is chosen', () => {
    const r = open();
    expect(devicesJoinRefusal(r, 'bob')).toBeNull();
    expect(devicesJoinRefusal(r, 'ann')).toBe('joined');
    expect(devicesJoinRefusal(r, 'ann', { multiSeat: true })).toBeNull();
    expect(devicesJoinRefusal(startedDevices(plan), 'dan')).toBe('started');
  });

  it('lets one device hold several seats when asked, and does not ask a shared map for a fingerprint', () => {
    const r = ok(joinDevicesMatch(open(), 'ann', null, null, FINGERPRINT, { multiSeat: true })).record;
    expect(r.seats.map((s) => s?.user ?? null)).toEqual([null, 'ann', 'ann', null]);
    const shared = ok(createDevicesMatch(DRAW, 'ann', { mapId: null, map: island() }, planOf('H0', 'H1'), 0, SETTINGS, 'aw2', undefined, null, null));
    const started = ok(joinDevicesMatch(shared, 'bob', null, null, undefined));
    expect(started.record.progress).toMatchObject({ army: 0, current: 0 });
    expect(tell(started)).toEqual(['joined:0', 'turn:0']);
  });
});

describe('submitDevicesTurn', () => {
  const plan = planOf('C0', 'H0', 'H1', 'C1');

  it('writes one entry and passes the turn on: the computer\'s turn first, the sender\'s, then to the next human', () => {
    const r = startedDevices(plan);
    const u = sent(r, 1, [turn(0), turn(1)]);
    expect(u.entry).toEqual({ seq: 1, seat: 1, kind: 'turn', turns: [turn(0), turn(1)], ended: null });
    expect(u.record).toMatchObject({ seq: 1, last: u.entry, progress: { army: 2, day: 1, current: 2, actions: 2 } });
    expect(u.reply).toEqual({ seq: 1, progress: u.record.progress });
    expect(tell(u)).toEqual(['turn:2']);
    // The next human plays, then the computer after it, and the day changes at the wrap.
    const v = sent(u.record, 2, [turn(2), turn(3), turn(0)]);
    expect(v.record.progress).toMatchObject({ army: 1, day: 2, current: 1 });
    expect(reason(send(u.record, 2, [turn(2), turn(3)]))).toBe('incomplete');
  });

  it('refuses a chunk from someone else, at another seq, or that breaks the walk', () => {
    const r = startedDevices(plan);
    expect(reason(submitDevicesTurn(r, 'zed', { op: 'turn', match: r.id, seq: 0, turns: [turn(0), turn(1)], ended: null }))).toBe('notParticipant');
    expect(reason(send(r, 2, [turn(0), turn(1)]))).toBe('notYourTurn');
    expect(reason(send(r, 1, [turn(0), turn(1)], null, 3))).toBe('stale');
    expect(reason(send(r, 1, [turn(1)]))).toBe('order');
    expect(reason(send(r, 1, [turn(0)]))).toBe('own');
    expect(reason(send(r, 1, [turn(0), turn(1), turn(2)]))).toBe('human');
    expect(reason(send(r, 1, [turn(0), turn(1), turn(2, [], [])]))).toBe('human');
  });

  it('answers a retry of the last chunk the same way, and writes nothing twice', () => {
    const r = startedDevices(plan);
    const u = sent(r, 1, [turn(0), turn(1)]);
    const again = ok(send(u.record, 1, [turn(0), turn(1)], null, 0));
    expect(again.record).toBe(u.record);
    expect(again.entry).toBeNull();
    expect(again.notify).toEqual([]);
    expect(again.reply).toEqual(u.reply);
    // Another content at the old seq is stale, another sender is not a retry.
    expect(reason(send(u.record, 1, [turn(0), turn(1, [], [END, END])], null, 0))).toBe('notYourTurn');
    expect(reason(send(u.record, 2, [turn(0), turn(1)], null, 0))).toBe('stale');
  });

  it('refuses a chunk before the battle starts and after it ended', () => {
    const open = ok(createDevicesMatch(DRAW, 'ann', { rom: FINGERPRINT }, plan, 1, SETTINGS, 'aw2', ['orangeStar', 'blueMoon', 'greenEarth', 'yellowComet'], null, null));
    expect(reason(submitDevicesTurn(open, 'ann', { op: 'turn', match: open.id, seq: 0, turns: [turn(0), turn(1)], ended: null }))).toBe('notStarted');
    const over = ok(resignDevices(startedDevices(planOf('H0', 'H1')), userAt(0))).record;
    expect(over.progress?.ended).toEqual({ winnerTeam: 1 });
    expect(reason(send(over, 1, [turn(0), turn(1)]))).toBe('ended');
  });

  it('claims the end: the battle ends, every human seat is told', () => {
    const r = startedDevices(planOf('H0', 'H1', 'C0'));
    expect(reason(send(r, 0, [turn(0, [1])]))).toBe('ended');
    const u = sent(r, 0, [turn(0, [1])], { winnerTeam: 0 });
    expect(u.record.progress).toMatchObject({ current: null, ended: { winnerTeam: 0 }, out: [1] });
    expect(u.entry).toMatchObject({ kind: 'turn', ended: { winnerTeam: 0 } });
    expect(tell(u)).toEqual(['ended:0', 'ended:1']);
  });

  it('resets the sender\'s missed turns', () => {
    const duel = startedDevices(planOf('H0', 'H1'));
    const late = ok(timeoutDevices(duel)).record;
    expect(late.seats[0]?.missed).toBe(1);
    // H1 plays H0's forced turn and its own; H0 comes back and plays, its count back to 0.
    const back = sent(late, 1, [turn(0), turn(1)]);
    expect(back.record.progress?.current).toBe(0);
    const again = sent(back.record, 0, [turn(0)]);
    expect(again.record.seats[0]?.missed).toBe(0);
    expect(again.record.seats[1]?.missed).toBe(0);
  });
});

describe('resignDevices', () => {
  it('queues a resignation in turn and hands the turn to the next human, whose chunk then plays it', () => {
    const r = startedDevices(planOf('H0', 'H1', 'H2', 'C0'));
    const u = ok(resignDevices(r, userAt(0)));
    expect(u.entry).toEqual({ seq: 1, seat: 0, kind: 'resign' });
    expect(u.record.progress).toMatchObject({ current: 1, forced: [['resign'], [], [], []], ended: null });
    expect(tell(u)).toEqual(['turn:1']);
    expect(u.reply).toMatchObject({ seq: 1 });
    // H1's chunk starts with H0's resignation, then its own turn.
    expect(reason(send(u.record, 1, [turn(1)]))).toBe('order');
    expect(reason(send(u.record, 1, [turn(0, [], [END]), turn(1)]))).toBe('forced');
    const v = sent(u.record, 1, [turn(0, [0], [RESIGN]), turn(1)]);
    expect(v.record.progress).toMatchObject({ army: 2, current: 2, out: [0] });
  });

  it('queues an out-of-turn resignation without changing whose turn it is', () => {
    const r = startedDevices(planOf('H0', 'H1', 'H2', 'C0'));
    const u = ok(resignDevices(r, userAt(2)));
    expect(u.record.progress).toMatchObject({ current: 0, forced: [[], [], ['resign'], []] });
    expect(tell(u)).toEqual([]);
    const v = sent(u.record, 0, [turn(0)]);
    // H1's chunk plays H2's resignation after its own turn, then the computer, up to H0.
    const w = sent(v.record, 1, [turn(1), turn(2, [2], [RESIGN]), turn(3)]);
    expect(w.record.progress).toMatchObject({ army: 0, day: 2, current: 0, out: [2] });
    expect(reason(resignDevices(u.record, userAt(2)))).toBe('defeated');
  });

  it('ends the battle at once when fewer than two teams are left in play', () => {
    const r = startedDevices(planOf('H0', 'H1', 'C0'));
    const u = ok(resignDevices(r, userAt(1)));
    expect(u.record.progress).toMatchObject({ current: null, ended: { winnerTeam: 0 } });
    expect(tell(u)).toEqual(['ended:0', 'ended:1']);
    expect(reason(resignDevices(u.record, userAt(0)))).toBe('ended');
  });

  it('refuses a stranger and a battle that has not started', () => {
    const r = startedDevices(planOf('H0', 'H1'));
    expect(reason(resignDevices(r, 'zed'))).toBe('notParticipant');
    const open = ok(createDevicesMatch(DRAW, 'ann', { rom: FINGERPRINT }, planOf('H0', 'H1'), 0, SETTINGS, 'aw2', ['orangeStar', 'blueMoon'], null, null));
    expect(reason(resignDevices(open, 'ann'))).toBe('notStarted');
  });
});

describe('timeoutDevices', () => {
  it('forces an endTurn and passes the turn on, consumed by the next chunk', () => {
    const r = startedDevices(planOf('H0', 'C1', 'H1', 'C0'));
    const u = ok(timeoutDevices(r));
    expect(u.entry).toEqual({ seq: 1, seat: 0, kind: 'timeout', action: 'endTurn' });
    expect(u.record.progress).toMatchObject({ current: 2, forced: [['endTurn'], [], [], []] });
    expect(u.record.seats[0]?.missed).toBe(1);
    expect(u.reply).toBeNull();
    expect(tell(u)).toEqual(['turn:2']);
    const v = sent(u.record, 2, [turn(0), turn(1), turn(2), turn(3)]);
    expect(v.record.progress).toMatchObject({ army: 0, day: 2, current: 0, forced: [[], [], [], []] });
  });

  it('resigns the seat that misses a second turn in a row, out after its forced turn', () => {
    const r = startedDevices(planOf('H0', 'H1', 'C0', 'C1'));
    const a = ok(timeoutDevices(r)).record;
    const b = ok(timeoutDevices(a));
    // H1 missed its first turn: forced too, and the turn comes back to H0, which then misses again.
    expect(b.record.progress).toMatchObject({ current: 0, forced: [['endTurn'], ['endTurn'], [], []] });
    const c = ok(timeoutDevices(b.record));
    expect(c.entry).toMatchObject({ kind: 'timeout', action: 'resign', seat: 0 });
    // H0 resigned: fewer than two teams? H1's team 1 and the computers' teams 0 and 1 remain: the battle goes on, H1 sends the chunk.
    expect(c.record.progress).toMatchObject({ current: 1, forced: [['endTurn', 'resign'], ['endTurn'], [], []], ended: null });
    const d = sent(c.record, 1, [turn(0), turn(1), turn(2), turn(3), turn(0, [0], [RESIGN]), turn(1), turn(2), turn(3)]);
    expect(d.record.progress).toMatchObject({ army: 1, day: 3, out: [0], forced: [[], [], [], []], current: 1 });
  });

  it('ends the battle when the seat that resigns leaves fewer than two teams', () => {
    const r = startedDevices(planOf('H0', 'H1'));
    const a = ok(timeoutDevices(r)).record;
    const b = ok(timeoutDevices(a)).record;
    const c = ok(timeoutDevices(b));
    expect(c.record.progress).toMatchObject({ current: null, ended: { winnerTeam: 1 } });
    expect(tell(c)).toEqual(['ended:0', 'ended:1']);
  });

  it('refuses a battle without a limit, not started or ended', () => {
    expect(reason(timeoutDevices(startedDevices(planOf('H0', 'H1'), { ...SETTINGS, turnHours: null })))).toBe('noLimit');
    const open = ok(createDevicesMatch(DRAW, 'ann', { rom: FINGERPRINT }, planOf('H0', 'H1'), 0, SETTINGS, 'aw2', ['orangeStar', 'blueMoon'], null, null));
    expect(reason(timeoutDevices(open))).toBe('notStarted');
    const over = ok(resignDevices(startedDevices(planOf('H0', 'H1')), userAt(0))).record;
    expect(reason(timeoutDevices(over))).toBe('ended');
  });
});
