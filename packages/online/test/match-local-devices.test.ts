import { describe, expect, it } from 'vitest';
import { applyAction, type Action, type GameState, type MapDef, type Ruleset } from '@awm/engine';
import {
  deviceGameSetup,
  LocalMatches,
  ownTurn,
  playPendingTurns,
  playTurnsAfter,
  replayDevices,
  rulesFor,
  type DeviceCheckpoint,
  type LocalMatchData,
  type MapFingerprint,
  type NewDevicesMatchRequest,
  type Profile,
} from '../src/index.js';
import { DEMO_MAPS } from './match-games.js';
import { FINGERPRINT, SETTINGS, ok, planOf } from './devices-games.js';
import { humanTurn, islandWith } from './devices-replay-games.js';

/** `LocalMatches` and battles between devices (docs/MATCHES.md § 13): the same pure core as the function, one device holding every human seat. */

const ann: Profile = { id: 'u-ann', name: 'Ann' };
const bob: Profile = { id: 'u-bob', name: 'Bob' };
const ARMIES = ['orangeStar', 'blueMoon', 'greenEarth'];
const HOUR = 3_600_000;

function service(stored: LocalMatchData | null = null) {
  let user: Profile = ann;
  let saved: LocalMatchData | null = stored;
  let n = 0;
  const clock = { now: Date.parse('2026-12-18T12:00:00Z') };
  const matches = new LocalMatches(
    { user: () => user, get: async () => null },
    { seed: () => 42, random: (k) => new Uint8Array(k).fill(++n), now: () => clock.now, storage: { load: () => saved, save: (d) => (saved = structuredClone(d)) } },
  );
  return { matches, clock, as: (p: Profile) => (user = p), saved: () => saved };
}

/** A battle with a computer first and two humans on a ROM's map (rebuilt on the device as `islandWith(3)`), the creator in seat 1. */
const romBattle = (patch: Partial<NewDevicesMatchRequest> = {}): NewDevicesMatchRequest => ({
  source: { rom: FINGERPRINT },
  plan: planOf('C0', 'H1', 'H2'),
  seat: 1,
  settings: SETTINGS,
  base: 'aw2',
  armies: ARMIES,
  co: null,
  ...patch,
});

/** What a device keeps of a battle: its checkpoint, brought up to date by the log's new entries only. */
interface Device {
  matches: LocalMatches;
  id: string;
  map: MapDef;
  cp: DeviceCheckpoint | null;
}

async function sync(d: Device) {
  const log = await d.matches.devicesLog(d.id, d.cp?.seq);
  expect(log.entries.every((e) => e.seq > (d.cp?.seq ?? 0))).toBe(true);
  const setup = deviceGameSetup(log.setup, d.map, log.seats);
  const replayed = replayDevices(setup, log.setup.plan, log.entries, d.cp ?? undefined);
  if (!replayed.ok) throw new Error(`${replayed.seq}:${replayed.reason}:${replayed.detail}`);
  d.cp = { seq: replayed.seq, state: replayed.state, progress: replayed.progress };
  expect(replayed.seq).toBe(log.seq);
  expect(replayed.progress).toEqual(log.progress);
  return { log, cp: d.cp, rules: rulesFor(d.map, log.setup.base).rules };
}

/** The chunk of the human whose turn it is, built from the replayed log as a device does, then sent. */
async function playChunk(d: Device, play: (state: GameState, rules: Ruleset) => Action[]) {
  const { log, cp, rules } = await sync(d);
  const plan = log.setup.plan;
  const pending = ok(playPendingTurns(rules, plan, cp));
  let { turns, ended } = pending;
  if (!pending.complete) {
    const state = structuredClone(pending.state);
    const actions = play(state, rules);
    for (const a of actions) applyAction(state, rules, a);
    const own = ownTurn(pending.state, state, cp.progress.current ?? 0, actions);
    const after = ok(playTurnsAfter(rules, plan, { state, progress: pending.progress }, own));
    turns = [...turns, own, ...after.turns];
    ended = after.ended;
  }
  return d.matches.sendTurn(d.id, cp.seq, turns, ended);
}

describe('LocalMatches, a battle between devices', () => {
  it('plays a whole battle of 2 humans and a computer on a ROM map, as the function answers it', async () => {
    const { matches, as } = service();
    const map = islandWith(3, { dayLimit: 3 });
    const { match, code } = await matches.createDevices(romBattle());
    expect(match).toMatchObject({ kind: 'devices', status: 'open', mapName: '', base: 'aw2', current: null, seq: 0, mission: FINGERPRINT.mission });
    expect(match.seats.map((s) => [s.computer ?? false, s.you, s.name])).toEqual([[true, false, null], [false, true, 'Ann'], [false, false, null]]);

    // The invitation shows what the joiner's device must own before it chooses a CO.
    as(bob);
    expect(await matches.peek(code)).toEqual({ mapName: '', base: 'aw2', creator: 'Ann', taken: 1, seats: 2, kind: 'devices', fingerprint: FINGERPRINT, plan: planOf('C0', 'H1', 'H2') });
    const wrong: MapFingerprint = { ...FINGERPRINT, hash: 'b'.repeat(64) };
    await expect(matches.join(code, null)).rejects.toMatchObject({ code: 'invalid', reason: 'fingerprint' });
    await expect(matches.join(code, null, undefined, wrong)).rejects.toMatchObject({ code: 'invalid', reason: 'fingerprint' });
    await expect(matches.join(code, 'aw2:nobody', undefined, FINGERPRINT)).rejects.toMatchObject({ code: 'invalid', reason: 'co' });
    expect(await matches.list()).toEqual([]);
    // One device holds both human seats (the local backend lets any profile take any free seat).
    as(ann);
    const joined = await matches.join(code, null, undefined, FINGERPRINT);
    expect(joined).toMatchObject({ kind: 'devices', status: 'active', current: 1, yourTurn: true, day: 1, seq: 0 });
    await expect(matches.peek(code)).rejects.toMatchObject({ code: 'invalid', reason: 'started' });

    // Each chunk is built from the log fetched since the device's own seq, and sent at the battle's seq.
    const device: Device = { matches, id: match.id, map, cp: null };
    const first = await playChunk(device, humanTurn(2));
    expect(first.seq).toBe(1);
    expect(first.progress.current).toBe(2);
    expect((await matches.list())[0]).toMatchObject({ seq: 1, current: 2, yourTurn: true });
    for (let i = 0; i < 20 && !(await matches.list())[0]!.ended; i++) await playChunk(device, humanTurn(1));

    const [done] = await matches.list();
    expect(done).toMatchObject({ kind: 'devices', status: 'ended', yourTurn: false, deadline: null });
    expect(done!.ended).not.toBeNull();
    // The whole log replays to the server's own progress, from scratch.
    const whole = await matches.devicesLog(match.id);
    expect(whole.entries.map((e) => e.seq)).toEqual(Array.from({ length: whole.seq }, (_, i) => i + 1));
    const replayed = replayDevices(deviceGameSetup(whole.setup, map, whole.seats), whole.setup.plan, whole.entries);
    if (!replayed.ok) throw new Error(`${replayed.seq}:${replayed.reason}:${replayed.detail}`);
    expect(replayed.progress).toEqual(whole.progress);
    expect(whole.progress?.ended).toEqual(done!.ended);
    // Only the entries after a seq come back, and nothing after the last one.
    expect((await matches.devicesLog(match.id, 1)).entries.map((e) => e.seq)).toEqual(whole.entries.slice(1).map((e) => e.seq));
    expect((await matches.devicesLog(match.id, whole.seq)).entries).toEqual([]);
    // Once it ended nobody sends.
    await expect(matches.sendTurn(match.id, whole.seq, [{ seat: 0, actions: [{ type: 'endTurn' }], out: [] }], null)).rejects.toMatchObject({ reason: 'ended' });

    // A rematch: the same source, plan and armies, the player in the seat they held, a new invitation.
    const again = await matches.rematch(match.id);
    expect(again.code).not.toBe(code);
    expect(again.match).toMatchObject({ kind: 'devices', status: 'open', id: expect.not.stringMatching(match.id) });
    expect(again.match.seats.map((s) => [s.computer ?? false, s.you])).toEqual([[true, false], [false, true], [false, false]]);
    expect((await matches.peek(again.code)).fingerprint).toEqual(FINGERPRINT);
    expect((await matches.list()).map((m) => m.status)).toEqual(['open', 'ended']);
  });

  it('refuses a chunk that is not the sender\'s, stale or malformed, with the function\'s reasons', async () => {
    const { matches, as } = service();
    const { match, code } = await matches.createDevices(romBattle());
    const turn = (seat: number) => ({ seat, actions: [{ type: 'endTurn' } as const], out: [] });
    await expect(matches.sendTurn(match.id, 0, [turn(0), turn(1)], null)).rejects.toMatchObject({ reason: 'notStarted' });
    await matches.join(code, null, undefined, FINGERPRINT);
    await expect(matches.sendTurn(match.id, 5, [turn(0), turn(1)], null)).rejects.toMatchObject({ reason: 'stale' });
    await expect(matches.sendTurn(match.id, 0, [turn(1)], null)).rejects.toMatchObject({ reason: 'order' });
    await expect(matches.sendTurn(match.id, 0, [], null)).rejects.toMatchObject({ reason: 'turns' });
    await expect(matches.sendTurn('nope', 0, [turn(0)], null)).rejects.toMatchObject({ reason: 'match' });
    await expect(matches.sendTurn('00000000-0000-4000-8000-0000000000ff', 0, [turn(0)], null)).rejects.toMatchObject({ code: 'notFound' });
    expect((await matches.sendTurn(match.id, 0, [turn(0), turn(1)], null)).seq).toBe(1);
    // A retry of the last chunk after a lost answer gets the same answer, written once.
    expect((await matches.sendTurn(match.id, 0, [turn(0), turn(1)], null)).seq).toBe(1);
    expect((await matches.devicesLog(match.id)).entries).toHaveLength(1);
    // A stranger reads nothing and sends nothing.
    as(bob);
    await expect(matches.devicesLog(match.id)).rejects.toMatchObject({ code: 'notFound' });
    await expect(matches.sendTurn(match.id, 1, [turn(2)], null)).rejects.toMatchObject({ reason: 'notParticipant' });
  });

  it('refuses an order or an undo on it, a chunk on a server-refereed battle, and shows no view of it', async () => {
    const { matches } = service();
    const { match, code } = await matches.createDevices(romBattle());
    await matches.join(code, null, undefined, FINGERPRINT);
    await expect(matches.act(match.id, 0, { type: 'endTurn' })).rejects.toMatchObject({ code: 'invalid', reason: 'kind' });
    await expect(matches.undo(match.id, 0)).rejects.toMatchObject({ code: 'invalid', reason: 'kind' });
    await expect(matches.view(match.id)).rejects.toMatchObject({ code: 'notFound' });
    const referee = await matches.create({ map: DEMO_MAPS.river!, settings: { fog: false, funds: 1000, turnHours: 72 }, co: null });
    await expect(matches.sendTurn(referee.match.id, 0, [{ seat: 0, actions: [{ type: 'endTurn' }], out: [] }], null)).rejects.toMatchObject({ code: 'invalid', reason: 'kind' });
    await expect(matches.devicesLog(referee.match.id)).rejects.toMatchObject({ code: 'notFound' });
    // The two kinds are listed together; a server-refereed summary has no kind.
    const list = await matches.list();
    expect(list.map((m) => m.kind)).toEqual(expect.arrayContaining(['devices', undefined]));
    expect(list.find((m) => m.id === referee.match.id)).not.toHaveProperty('kind');
    expect(list.find((m) => m.id === referee.match.id)).not.toHaveProperty('mission');
  });

  it('keeps a battle on a shared map without a fingerprint, and times out a turn through its clock, then resigns', async () => {
    const { matches, clock } = service();
    const settings = SETTINGS;
    const { match, code } = await matches.createDevices({ source: { map: islandWith(2) }, plan: planOf('H0', 'H1'), seat: 0, settings, base: 'awds', co: null });
    expect(match).toMatchObject({ kind: 'devices', mapName: 'island', base: 'awds' });
    expect((await matches.peek(code)).fingerprint).toBeUndefined();
    const started = await matches.join(code, null);
    expect(started).toMatchObject({ status: 'active', current: 0 });
    expect(Date.parse(started.deadline ?? '')).toBe(clock.now + 24 * HOUR);

    clock.now += 23 * HOUR;
    expect((await matches.list())[0]!.seq).toBe(0);
    clock.now += 2 * HOUR;
    const [late] = await matches.list();
    expect(late).toMatchObject({ seq: 1, current: 1, day: 1 });
    expect(Date.parse(late!.deadline ?? '')).toBe(clock.now + 24 * HOUR);
    const log = await matches.devicesLog(match.id);
    expect(log.entries).toEqual([{ seq: 1, seat: 0, kind: 'timeout', action: 'endTurn' }]);
    expect(log.seats[0]).toMatchObject({ missed: 1 });
    const replayed = replayDevices(deviceGameSetup(log.setup, islandWith(2), log.seats), log.setup.plan, log.entries);
    expect(replayed.ok).toBe(true);

    await matches.resign(match.id);
    const [over] = await matches.list();
    expect(over).toMatchObject({ status: 'ended', seq: 2, ended: { winnerTeam: 0 } });
    expect((await matches.devicesLog(match.id, 1)).entries).toEqual([{ seq: 2, seat: 1, kind: 'resign' }]);
    await expect(matches.resign(match.id)).rejects.toMatchObject({ code: 'invalid', reason: 'ended' });
    // A rematch of an own or shared map keeps the map and the plan, the player in their seat.
    const again = await matches.rematch(match.id);
    expect(again.match).toMatchObject({ kind: 'devices', status: 'open', mapName: 'island' });
  });

  it('keeps old stored battles readable, and its devices next to them in the same storage', async () => {
    const first = service();
    await first.matches.create({ map: DEMO_MAPS.river!, settings: { fog: false, funds: 1000, turnHours: 72 }, co: null });
    // Data kept before battles between devices existed has no `devices` field.
    const old: LocalMatchData = structuredClone(first.saved()!);
    delete old.devices;
    const { matches, saved } = service(old);
    expect((await matches.list()).map((m) => m.kind)).toEqual([undefined]);
    const made = await matches.createDevices(romBattle());
    expect(Object.keys(saved()!.devices ?? {})).toEqual([made.match.id]);
    expect(Object.keys(saved()!.matches)).toHaveLength(1);
    // A new service reads both back from the storage.
    const next = service(saved());
    expect((await next.matches.list()).map((m) => m.kind).sort()).toEqual(['devices', undefined]);
    expect((await next.matches.devicesLog(made.match.id)).seats[1]).toMatchObject({ user: 'u-ann' });
  });

  it('refuses a request the function would refuse', async () => {
    const { matches } = service();
    await expect(matches.createDevices(romBattle({ seat: 0 }))).rejects.toMatchObject({ code: 'invalid', reason: 'seat' });
    await expect(matches.createDevices(romBattle({ armies: undefined }))).rejects.toMatchObject({ code: 'invalid', reason: 'armies' });
    await expect(matches.createDevices(romBattle({ co: 'aw2:nobody' }))).rejects.toMatchObject({ code: 'invalid', reason: 'co' });
    await expect(matches.createDevices(romBattle({ source: { mapId: '00000000-0000-4000-8000-0000000000aa' }, armies: undefined }))).rejects.toMatchObject({ code: 'notFound' });
  });
});
