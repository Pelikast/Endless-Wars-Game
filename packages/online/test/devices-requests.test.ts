import { describe, expect, it } from 'vitest';
import type { MapDef } from '@awm/engine';
import { checkMatchMap, checkMatchRequest, type MatchRequest } from '../src/index.js';
import { DEMO_MAPS } from './match-games.js';
import { DEVICE_MATCH, END, FINGERPRINT, SETTINGS, planOf, reason, turn } from './devices-games.js';

/** The requests of battles between devices (docs/MATCHES.md § 13.3), and that today's requests read exactly as before. */

const island = (): MapDef => structuredClone(DEMO_MAPS.island!);
const PLAN = planOf('H0', 'H1');
const ARMIES = ['orangeStar', 'blueMoon'];
const create = { op: 'createDevices', source: { rom: FINGERPRINT }, plan: PLAN, seat: 0, settings: SETTINGS, base: 'aw2', armies: ARMIES, co: 'aw2:andy' };

describe('checkMatchMap, for battles between devices', () => {
  it('lets computer armies in, and keeps the other rules of a shared map', () => {
    const computer = { ...island(), players: [{ army: 'orangeStar' }, { army: 'blueMoon', ai: true }] };
    expect(reason(checkMatchMap(computer))).toBe('ok');
    expect(reason(checkMatchMap(island()))).toBe('ok');
    expect(reason(checkMatchMap({ ...island(), objectives: [{ type: 'timeLimit', player: 0, timed: 1, seconds: 600 }] }))).toBe('clock');
    expect(reason(checkMatchMap({ ...island(), name: '' }))).toBe('noName');
    expect(reason(checkMatchMap({ ...island(), scriptedTurns: [{ player: 1, day: 1, orders: [] }] }))).toBe('scripted');
  });
});

describe('createDevices', () => {
  it('accepts a ROM source with its armies, a published map and an inline map', () => {
    expect(checkMatchRequest(create)).toEqual({ ok: true, value: { ...create } });
    const published = { ...create, source: { mapId: DEVICE_MATCH }, armies: undefined, tagCo: null };
    expect(checkMatchRequest(published)).toMatchObject({ ok: true, value: { source: { mapId: DEVICE_MATCH }, tagCo: null } });
    expect(reason(checkMatchRequest({ ...published, source: { map: island() } }))).toBe('ok');
    const three = { ...create, plan: planOf('H0', 'H1', 'C1'), armies: [...ARMIES, 'greenEarth'] };
    expect(reason(checkMatchRequest(three))).toBe('ok');
  });

  it('refuses each field with its reason', () => {
    const r = (patch: object) => reason(checkMatchRequest({ ...create, ...patch }));
    expect(r({ source: {} })).toBe('source');
    expect(r({ source: { rom: FINGERPRINT, mapId: DEVICE_MATCH } })).toBe('source');
    expect(r({ source: { rom: { ...FINGERPRINT, hash: 'x' } } })).toBe('source');
    expect(r({ source: { mapId: 'nope' }, armies: undefined })).toBe('source');
    expect(r({ source: { map: { ...island(), name: '' } }, armies: undefined })).toBe('noName');
    expect(r({ armies: undefined })).toBe('armies');
    expect(r({ armies: ['orangeStar', 'purple'] })).toBe('armies');
    expect(r({ source: { mapId: DEVICE_MATCH } })).toBe('armies');
    expect(r({ plan: planOf('H0', 'C1') })).toBe('plan');
    expect(r({ plan: planOf('H0', 'H1', 'C1') })).toBe('plan');
    expect(r({ seat: 2 })).toBe('seat');
    expect(r({ plan: planOf('H0', 'H1', 'C1'), armies: [...ARMIES, 'greenEarth'], seat: 2 })).toBe('seat');
    expect(r({ seat: -1 })).toBe('seat');
    expect(r({ settings: { ...SETTINGS, funds: -1 } })).toBe('settings');
    expect(r({ base: 'aw3' })).toBe('base');
    expect(r({ base: 'awds' })).toBe('base');
    expect(r({ co: 'x'.repeat(65) })).toBe('co');
    expect(r({ tagCo: 3 })).toBe('co');
  });

  it('takes the base of a shared map from the request', () => {
    expect(checkMatchRequest({ ...create, source: { mapId: DEVICE_MATCH }, armies: undefined, base: 'awds' })).toMatchObject({ ok: true, value: { base: 'awds' } });
  });
});

describe('turn', () => {
  const chunk = { op: 'turn', match: DEVICE_MATCH, seq: 2, turns: [turn(0), turn(1, [0])], ended: null };

  it('accepts a chunk and keeps only the fields of its turns', () => {
    const checked = checkMatchRequest({ ...chunk, turns: [{ ...turn(0), extra: 1 }], ended: { winnerTeam: 1 } });
    expect(checked).toEqual({ ok: true, value: { op: 'turn', match: DEVICE_MATCH, seq: 2, turns: [turn(0)], ended: { winnerTeam: 1 } } });
    expect(reason(checkMatchRequest(chunk))).toBe('ok');
    expect(reason(checkMatchRequest({ ...chunk, ended: { winnerTeam: null } }))).toBe('ok');
  });

  it('accepts the clock\'s and the resignation\'s actions a device plays, and refuses unknown ones', () => {
    const only = (action: object) => ({ ...chunk, turns: [{ seat: 0, actions: [action], out: [] }] });
    for (const type of ['timeUp', 'laser', 'resign']) expect(reason(checkMatchRequest(only({ type })))).toBe('ok');
    expect(reason(checkMatchRequest(only({ type: 'teleport' })))).toBe('turns');
    const long = { type: 'move', unit: 1, path: Array.from({ length: 1000 }, (_, i) => [i, i]), then: { type: 'wait' } };
    expect(reason(checkMatchRequest(only(long)))).toBe('turns');
    // The AW1 computer's memory on a map full of properties is longer than any order.
    const memo = (tiles: number) => ({ ...END, memo: { at: 0, turnStart: { front: Array.from({ length: tiles }, (_, i) => i), enemyHoldings: 0 } } });
    expect(reason(checkMatchRequest(only(memo(2500))))).toBe('ok');
    expect(reason(checkMatchRequest(only(memo(25_000))))).toBe('turns');
  });

  it('refuses each field with its reason', () => {
    const r = (patch: object) => reason(checkMatchRequest({ ...chunk, ...patch }));
    expect(r({ match: 'x' })).toBe('match');
    expect(r({ seq: -1 })).toBe('seq');
    expect(r({ seq: 0.5 })).toBe('seq');
    expect(r({ turns: [] })).toBe('turns');
    expect(r({ turns: 'x' })).toBe('turns');
    expect(r({ turns: Array.from({ length: 16 }, () => turn(0)) })).toBe('turns');
    expect(r({ turns: [{ seat: 5, actions: [END], out: [] }] })).toBe('turns');
    expect(r({ turns: [{ seat: 4, actions: [END], out: [] }] })).toBe('ok');
    expect(r({ turns: [{ seat: 0, actions: [], out: [] }] })).toBe('turns');
    expect(r({ turns: [{ seat: 0, actions: [END], out: [9] }] })).toBe('turns');
    expect(r({ turns: [{ seat: 0, actions: [END] }] })).toBe('turns');
    expect(r({ turns: [{ seat: 0, actions: Array.from({ length: 5009 }, () => END), out: [] }] })).toBe('turns');
    expect(r({ turns: Array.from({ length: 5 }, () => ({ seat: 0, actions: Array.from({ length: 4001 }, () => END), out: [] })) })).toBe('turns');
    expect(r({ ended: undefined })).toBe('ended');
    expect(r({ ended: { winnerTeam: 5 } })).toBe('ended');
    expect(r({ ended: { winnerTeam: 4 } })).toBe('ok');
    expect(r({ ended: { winnerTeam: 'a' } })).toBe('ended');
  });
});

describe('join and the requests that were already there', () => {
  it('carries an optional fingerprint, refused when it is malformed', () => {
    expect(checkMatchRequest({ op: 'join', code: 'ABCDEFGH', co: null, fingerprint: FINGERPRINT })).toEqual({ ok: true, value: { op: 'join', code: 'ABCDEFGH', co: null, fingerprint: FINGERPRINT } });
    expect(reason(checkMatchRequest({ op: 'join', code: 'ABCDEFGH', co: null, fingerprint: { ...FINGERPRINT, reader: 0 } }))).toBe('fingerprint');
    expect(reason(checkMatchRequest({ op: 'join', code: 'ABCDEFGH', co: null, fingerprint: 'x' }))).toBe('fingerprint');
  });

  it('reads today\'s requests as before', () => {
    const joined = checkMatchRequest({ op: 'join', code: 'abcd-efgh', co: 'aw2:andy', tagCo: null });
    expect(joined).toEqual({ ok: true, value: { op: 'join', code: 'ABCDEFGH', co: 'aw2:andy', tagCo: null } });
    const act: MatchRequest = { op: 'act', match: DEVICE_MATCH, seq: 1, action: END };
    expect(checkMatchRequest(act)).toEqual({ ok: true, value: act });
    expect(reason(checkMatchRequest({ op: 'delete' }))).toBe('op');
  });
});
