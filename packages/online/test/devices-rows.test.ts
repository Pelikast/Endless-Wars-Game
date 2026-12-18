import { describe, expect, it } from 'vitest';
import type { MapDef } from '@awm/engine';
import {
  canonicalJson,
  createMatch,
  deviceEntryOf,
  deviceLogRow,
  deviceMatchRow,
  deviceRecordOf,
  devicesCommit,
  devicesDeadline,
  deviceSeatRows,
  matchRow,
  matchSummary,
  seatRows,
  type DeviceRecord,
  type DeviceTurn,
  type DeviceUpdate,
} from '../src/index.js';
import { createDevicesMatch, joinDevicesMatch, resignDevices, submitDevicesTurn, timeoutDevices } from '../src/server.js';
import { DEMO_MAPS } from './match-games.js';
import { DEVICE_MATCH, FINGERPRINT, SETTINGS, ok, planOf, startedDevices, turn, userAt } from './devices-games.js';

/** A battle between devices as the database keeps it (devices/rows.ts): rows and back, what each change writes, the listed summary. */

const NOW = Date.UTC(2026, 11, 19, 12);
const HOUR = 3_600_000;
const DRAW = { id: DEVICE_MATCH, seed: 5, inviteHash: 'f'.repeat(64) };
const ARMIES = ['orangeStar', 'blueMoon', 'greenEarth'];
const NO_LIMIT = { ...SETTINGS, turnHours: null } as const;

const json = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Ann in seat 0 of H0 C1 H2, open. */
const opened = (settings = SETTINGS) => ok(createDevicesMatch(DRAW, userAt(0), { rom: FINGERPRINT }, planOf('H0', 'C1', 'H2'), 0, settings, 'aw2', ARMIES, null, null));

/** The battle read back from the JSON of its rows, as the edge function gets it from `match_load`. */
function throughRows(r: DeviceRecord): DeviceRecord {
  const c = devicesCommit(null, { record: r, entry: r.last }, NOW);
  return deviceRecordOf(json(deviceMatchRow(r, null)), r.inviteHash, json(deviceSeatRows(r)), json({ setup: c.shared.setup!, progress: r.progress }), c.log ? json(c.log) : null);
}

/** Both humans resign: the computer's team is the one left. */
const bothResign = (r: DeviceRecord): DeviceRecord => ok(resignDevices(ok(resignDevices(r, userAt(0))).record, userAt(2))).record;

const send = (r: DeviceRecord, seat: number, turns: DeviceTurn[], ended: { winnerTeam: number | null } | null = null): DeviceUpdate =>
  ok(submitDevicesTurn(r, userAt(seat), { op: 'turn', match: r.id, seq: r.seq, turns, ended }));

describe('device rows', () => {
  it('make the matches row from the record: open, active, then ended', () => {
    const r = opened();
    expect(deviceMatchRow(r, null)).toEqual({
      id: DEVICE_MATCH, map_id: null, map_name: '', base: 'aw2', armies: ARMIES, settings: SETTINGS, status: 'open', current_seat: null, day: 0, seq: 0,
      winner_team: null, deadline_at: null, kind: 'devices', fingerprint: FINGERPRINT,
    });
    const started = startedDevices(planOf('H0', 'C1', 'H2'));
    expect(deviceMatchRow(started, 'later')).toMatchObject({ status: 'active', current_seat: 0, day: 1, deadline_at: 'later', winner_team: null });
    const ended = bothResign(started);
    expect(ended.progress?.ended).toEqual({ winnerTeam: 1 });
    expect(deviceMatchRow(ended, null)).toMatchObject({ status: 'ended', current_seat: null, winner_team: 1, seq: 2 });
  });

  it('name a shared map and leave its fingerprint out; a ROM source has an empty name', () => {
    const map: MapDef = structuredClone(DEMO_MAPS.island!);
    const r = ok(createDevicesMatch(DRAW, 'ann', { mapId: DEVICE_MATCH, map }, planOf('H0', 'H1'), 0, SETTINGS, 'aw2', undefined, null, null));
    expect(deviceMatchRow(r, null)).toMatchObject({ map_id: DEVICE_MATCH, map_name: map.name, fingerprint: null, kind: 'devices' });
  });

  it('give a row to each taken human seat and each computer seat, results once ended', () => {
    const plan = planOf('H0', 'C1', 'H2');
    const open = opened();
    expect(deviceSeatRows(open)).toEqual([
      { seat: 0, user_id: 'u0', team: 0, co: null, tag_co: null, missed: 0, resigned: false, result: null, computer: false },
      { seat: 1, user_id: null, team: 1, co: null, tag_co: null, missed: 0, resigned: false, result: null, computer: true },
    ]);
    const started = startedDevices(plan);
    expect(deviceSeatRows(started).map((s) => [s.seat, s.user_id, s.computer])).toEqual([[0, 'u0', false], [1, null, true], [2, 'u2', false]]);
    expect(deviceSeatRows(bothResign(started)).map((s) => s.result)).toEqual(['lost', 'won', 'lost']);
  });

  it('give every seat a loss when nobody won, and carry a computer seat\'s CO and a human\'s missed turns', () => {
    const plan = [{ by: 'human' as const, team: 0 }, { by: 'computer' as const, team: 1, co: 'aw2:max', tagCo: null }, { by: 'human' as const, team: 1 }];
    const r = ok(createDevicesMatch(DRAW, 'u0', { rom: FINGERPRINT }, plan, 0, SETTINGS, 'aw2', ARMIES, 'aw2:andy', null));
    const started = ok(joinDevicesMatch(r, 'u2', null, null, FINGERPRINT)).record;
    const timed = ok(timeoutDevices(started)).record;
    const rows = deviceSeatRows(timed);
    expect(rows.map((s) => [s.seat, s.co, s.missed])).toEqual([[0, 'aw2:andy', 1], [1, 'aw2:max', 0], [2, null, 0]]);
    const draw = { ...timed, progress: { ...timed.progress!, ended: { winnerTeam: null } } };
    expect(deviceSeatRows(draw).map((s) => s.result)).toEqual(['lost', 'lost', 'lost']);
    expect(deviceMatchRow(draw, null)).toMatchObject({ status: 'ended', winner_team: null });
  });

  it('round-trip entries through their log rows', () => {
    const r = startedDevices(planOf('H0', 'C1', 'H2'));
    const chunk = send(r, 0, [turn(0), turn(1)]);
    const timeout = ok(timeoutDevices(chunk.record));
    const resign = ok(resignDevices(timeout.record, userAt(2)));
    for (const u of [chunk, timeout, resign]) {
      const row = deviceLogRow(u.entry!);
      expect(deviceEntryOf(json(row))).toEqual(u.entry);
      expect(row).toMatchObject({ seq: u.entry!.seq, seat: u.entry!.seat, kind: u.entry!.kind });
    }
    expect(deviceLogRow(resign.entry!).body).toEqual({});
    expect(deviceLogRow(timeout.entry!).body).toEqual({ action: 'endTurn' });
  });

  it('read the battle back from its rows at every step, with the log\'s last entry', () => {
    const open = opened();
    expect(throughRows(open)).toEqual(open);
    const started = startedDevices(planOf('H0', 'C1', 'H2'));
    expect(throughRows(started)).toEqual(started);
    const chunk = send(started, 0, [turn(0), turn(1)]);
    expect(throughRows(chunk.record)).toEqual(chunk.record);
    expect(canonicalJson(throughRows(chunk.record).last)).toBe(canonicalJson(chunk.entry));
    const timeout = ok(timeoutDevices(chunk.record));
    const resign = ok(resignDevices(timeout.record, userAt(2)));
    expect(throughRows(timeout.record)).toEqual(timeout.record);
    expect(throughRows(resign.record)).toEqual(resign.record);
    // A taken seat's deleted account reads back with no user.
    const rows = json(deviceSeatRows(started)).map((s) => (s.seat === 2 ? { ...s, user_id: null } : s));
    const gone = deviceRecordOf(json(deviceMatchRow(started, null)), started.inviteHash, rows, { setup: started.setup, progress: started.progress }, null);
    expect(gone.seats.map((s) => s?.user ?? null)).toEqual(['u0', null, null]);
  });
});

describe('devicesDeadline', () => {
  const plan = planOf('H0', 'C1', 'H2');
  const started = startedDevices(plan);

  it('starts with the battle, restarts with each chunk and timeout, and none without a limit or after the end', () => {
    expect(devicesDeadline(opened(), started, null, NOW, null)).toBe(new Date(NOW + 24 * HOUR).toISOString());
    const chunk = send(started, 0, [turn(0), turn(1)]);
    expect(devicesDeadline(started, chunk.record, chunk.entry, NOW + HOUR, 'old')).toBe(new Date(NOW + 25 * HOUR).toISOString());
    const timeout = ok(timeoutDevices(chunk.record));
    expect(devicesDeadline(chunk.record, timeout.record, timeout.entry, NOW + 2 * HOUR, 'old')).toBe(new Date(NOW + 26 * HOUR).toISOString());
    const noLimit = startedDevices(plan, NO_LIMIT);
    expect(devicesDeadline(null, noLimit, null, NOW, null)).toBeNull();
    const over = bothResign(started);
    expect(devicesDeadline(started, over, { seq: 1, seat: 0, kind: 'resign' }, NOW, 'old')).toBeNull();
    expect(devicesDeadline(null, opened(), null, NOW, null)).toBeNull();
  });

  it('keeps the old one when a resignation is out of turn, and moves it when the resigner held the turn', () => {
    const out = ok(resignDevices(started, userAt(2)));
    expect(out.record.progress?.current).toBe(0);
    expect(devicesDeadline(started, out.record, out.entry, NOW, 'old')).toBe('old');
    const four = startedDevices(planOf('H0', 'H1', 'H2', 'C3'));
    const inTurn = ok(resignDevices(four, userAt(0)));
    expect(inTurn.record.progress?.current).toBe(1);
    expect(devicesDeadline(four, inTurn.record, inTurn.entry, NOW, 'old')).toBe(new Date(NOW + 24 * HOUR).toISOString());
  });
});

describe('devicesCommit', () => {
  it('sends the setup with the creation only, and the log row of the change\'s entry', () => {
    const open = opened();
    const created = devicesCommit(null, { record: open, entry: null }, NOW);
    expect(created.shared).toEqual({ setup: open.setup, progress: null });
    expect(created.log).toBeNull();
    expect(created.match).toMatchObject({ status: 'open', kind: 'devices', fingerprint: FINGERPRINT, deadline_at: null });
    expect('id' in created.match).toBe(false);
    const started = ok(joinDevicesMatch(open, 'u2', null, null, FINGERPRINT));
    const joined = devicesCommit({ record: open, deadline: null }, started, NOW);
    expect(joined.shared).toEqual({ setup: null, progress: started.record.progress });
    expect(joined.match.deadline_at).toBe(new Date(NOW + 24 * HOUR).toISOString());
    const r = startedDevices(planOf('H0', 'C1', 'H2'));
    const chunk = send(r, 0, [turn(0), turn(1)]);
    const c = devicesCommit({ record: r, deadline: 'old' }, chunk, NOW);
    expect(c.log).toEqual(deviceLogRow(chunk.entry!));
    expect(c.match).toMatchObject({ seq: 1, current_seat: 2, deadline_at: new Date(NOW + 24 * HOUR).toISOString() });
    expect(devicesCommit({ record: r, deadline: 'old' }, { record: r, entry: null }, NOW).log).toBeNull();
  });
});

describe('a device battle in the Battles tab', () => {
  const names: Record<string, string> = { u0: 'Ann', u2: 'Cat' };
  const summary = (r: DeviceRecord, user: string) =>
    matchSummary(deviceMatchRow(r, null), deviceSeatRows(r).map((s) => ({ ...s, name: s.user_id ? names[s.user_id] ?? null : null })), user);

  it('says its kind and marks the computer seats', () => {
    const r = startedDevices(planOf('H0', 'C1', 'H2'));
    const mine = summary(r, 'u0');
    expect(mine).toMatchObject({ kind: 'devices', status: 'active', current: 0, yourTurn: true, mapName: '' });
    expect(mine.seats.map((s) => [s.army, s.name, s.you, s.computer ?? false])).toEqual([['orangeStar', 'Ann', true, false], ['blueMoon', null, false, true], ['greenEarth', 'Cat', false, false]]);
    expect(summary(r, 'u2').yourTurn).toBe(false);
  });

  it('leaves a server-refereed battle\'s summary as it was', () => {
    const r = ok(createMatch({ id: DEVICE_MATCH, seed: 5, inviteHash: 'f'.repeat(64) }, 'ann', { mapId: null, map: DEMO_MAPS.river! }, SETTINGS, null, null));
    const s = matchSummary(matchRow(r, null), seatRows(r).map((x) => ({ ...x, name: 'Ann' })), 'ann');
    expect('kind' in s).toBe(false);
    expect(s.seats.every((x) => !('computer' in x))).toBe(true);
  });
});
