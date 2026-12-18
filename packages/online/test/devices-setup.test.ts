import { describe, expect, it } from 'vitest';
import type { MatchSeat } from '../src/index.js';
import { checkDeviceMap, deviceGameSetup, mapFingerprint, playPendingTurns, playTurnsAfter, startGame, type DeviceSetup } from '../src/index.js';
import { AI_REVISION } from '@awm/ai';
import { END, FINGERPRINT, SETTINGS, planOf } from './devices-games.js';
import { islandWith, startBattle } from './devices-replay-games.js';

/** What every device starts a battle between devices from, and whether a device owns the battle's map (docs/MATCHES.md § 13.4). */

const seat = (co: string | null, tagCo: string | null = null): MatchSeat => ({ user: 'u', co, tagCo, missed: 0, resigned: false });

describe('deviceGameSetup', () => {
  const plan = [
    { by: 'computer' as const, team: 1, co: 'awds:sami', tagCo: 'awds:max' },
    { by: 'human' as const, team: 0 },
    { by: 'human' as const, team: 0 },
  ];
  const setup: DeviceSetup = { source: { mapId: 'm-1', map: islandWith(3) }, plan, settings: { fog: true, funds: 7000, turnHours: 72 }, base: 'awds', armies: ['orangeStar', 'blueMoon', 'greenEarth'], seed: 42, aiRevision: 3 };
  const seats = [null, seat('awds:andy', 'awds:eagle'), seat(null)];

  it('applies the plan\'s teams, the seats\' COs, the computer flags, the settings, the seed and the recorded AI revision', () => {
    const game = deviceGameSetup(setup, islandWith(3), seats);
    expect(game).toMatchObject({ mapId: 'm-1', base: 'awds', seed: 42, aiRevision: 3, cos: ['awds:sami', 'awds:andy', null], tagCos: ['awds:max', 'awds:eagle', null], ai: [true, false, false], aiLevel: ['normal', 'normal', 'normal'] });
    expect('settings' in game).toBe(false);
    expect(game.map).toMatchObject({ fog: true, startingFunds: 7000 });
    expect(game.map.players.map((p) => p.team)).toEqual([1, 0, 0]);
    expect(game.map.players.some((p) => 'funds' in p)).toBe(false);
    const { state } = startGame(game);
    expect(state.players.map((p) => [p.team, p.ai, p.co?.id ?? null, p.tag?.co.id ?? null])).toEqual([
      [1, true, 'sami', 'max'],
      [0, false, 'andy', 'eagle'],
      [0, false, null, null],
    ]);
    expect(state.fog).toBe(true);
    expect(state.aiRevision).toBe(3);
  });

  it('drops the map\'s own funds, ignores its computer flags, and names a ROM battle after its mission', () => {
    const map = islandWith(3);
    map.players = map.players.map((p) => ({ ...p, funds: 99, ai: true, team: 2 }));
    const rom: DeviceSetup = { ...setup, source: { rom: FINGERPRINT }, aiRevision: AI_REVISION, settings: SETTINGS };
    const game = deviceGameSetup(rom, map, [null, null, null]);
    expect(game.mapId).toBe('aw2:147:hard');
    expect(game.ai).toEqual([true, false, false]);
    expect(game.map.players.map((p) => p.team)).toEqual([1, 0, 0]);
    expect(map.players.every((p) => p.team === 2)).toBe(true);
    expect(startGame(game).state.players.map((p) => p.funds).every((f) => f !== 99)).toBe(true);
    expect(deviceGameSetup({ ...setup, source: { mapId: null, map } }, map, seats).mapId).toBe('');
  });
});

describe('checkDeviceMap', () => {
  const plan = planOf('H0', 'C1', 'H2');
  const base = (map = islandWith(3)): DeviceSetup => ({ source: { mapId: null, map }, plan, settings: SETTINGS, base: 'awds', armies: ['orangeStar', 'blueMoon', 'greenEarth'], seed: 1, aiRevision: 1 });

  it('accepts the map a ROM battle was fingerprinted on, and refuses another', async () => {
    const map = islandWith(3);
    const rom = { ...base(), source: { rom: await mapFingerprint('awds', 'awds:3:1', 2, map) } };
    expect(await checkDeviceMap(rom, map)).toBeNull();
    const other = islandWith(3);
    other.units.pop();
    expect(await checkDeviceMap(rom, other)).toBe('fingerprint');
    // Dialogues and the name are not what the fingerprint holds.
    expect(await checkDeviceMap(rom, { ...map, name: 'renamed', dialogues: [] })).toBeNull();
  });

  it('accepts a shared map with the plan\'s armies, and refuses another number or other armies', async () => {
    expect(await checkDeviceMap(base(), islandWith(3))).toBeNull();
    expect(await checkDeviceMap(base(), islandWith(4))).toBe('plan');
    expect(await checkDeviceMap(base(), islandWith(2))).toBe('plan');
    const swapped = islandWith(3);
    swapped.players = [swapped.players[1]!, swapped.players[0]!, swapped.players[2]!];
    expect(await checkDeviceMap(base(), swapped)).toBe('armies');
    expect(await checkDeviceMap({ ...base(), armies: ['orangeStar', 'blueMoon'] }, islandWith(3))).toBe('armies');
  });

  it('refuses a map the clock decides: a real-time limit or a battle satellite', async () => {
    const limit = islandWith(3, { objectives: [{ type: 'timeLimit', player: 0, timed: 1, seconds: 60 }] });
    expect(await checkDeviceMap(base(limit), limit)).toBe('clock');
    const satellite = islandWith(3, { satellite: { owner: 0, hp: 3, charge: 600 } });
    expect(await checkDeviceMap(base(satellite), satellite)).toBe('clock');
  });
});

describe('the chunk builders', () => {
  it('refuse what cannot be built, with a reason, and leave the position they were given untouched', () => {
    const b = startBattle(planOf('C0', 'H1', 'H2'));
    const before = JSON.stringify(b.pos);
    const pending = playPendingTurns(b.rules, b.record.setup.plan, b.pos);
    expect(pending.ok && pending.value.turns.map((t) => t.seat)).toEqual([0]);
    expect(JSON.stringify(b.pos)).toBe(before);
    expect(playPendingTurns(b.rules, b.record.setup.plan, { ...b.pos, progress: { ...b.pos.progress, current: null } })).toMatchObject({ ok: false, reason: 'ended' });
    if (!pending.ok) throw new Error(pending.reason);
    // The sender's turn has not been played: the state is still its own turn.
    const own = { seat: 1, actions: [END], out: [] };
    expect(playTurnsAfter(b.rules, b.record.setup.plan, pending.value, own)).toMatchObject({ ok: false, reason: 'own' });
    expect(playTurnsAfter(b.rules, b.record.setup.plan, pending.value, { ...own, seat: 2 })).toMatchObject({ ok: false, reason: 'own' });
  });
});
