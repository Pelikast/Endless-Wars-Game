import { describe, expect, it } from 'vitest';
import { AI_REVISION, nextAiAction } from '@awm/ai';
import type { Action, MapDef } from '@awm/engine';
import { LocalService, playAction, rankedSetup, RULES_REVISION, startGame, type DeviceRun, type LocalData, type MissionContent, type OldRecord } from '../src/index.js';

/** 6x5 plains, an HQ each; two tanks against an infantry: a game of a few days. */
function duel(): MapDef {
  const tiles = Array.from({ length: 30 }, (_, i) => (i === 0 ? { terrain: 'hq' as const, owner: 0 } : i === 29 ? { terrain: 'hq' as const, owner: 1 } : { terrain: 'plain' as const }));
  return {
    formatVersion: 1,
    name: 'Duel',
    width: 6,
    height: 5,
    tiles,
    units: [
      { type: 'tank', owner: 0, x: 0, y: 4 },
      { type: 'tank', owner: 0, x: 1, y: 4 },
      { type: 'infantry', owner: 1, x: 5, y: 0 },
    ],
    players: [{ army: 'orangeStar' }, { army: 'blueMoon', ai: true }],
    rules: { base: 'aw2' },
  };
}

/** The actions of a ranked game on `duel`, the person's moves chosen by the computer too. */
function play(seed: number): Action[] {
  let { rules, state } = startGame(rankedSetup('m', duel(), seed, 'normal', AI_REVISION, [null]));
  const actions: Action[] = [];
  for (let n = 0; n < 2000 && state.winnerTeam === null; n++) {
    const r = playAction(state, rules, nextAiAction(state, rules, state.current === 0 ? 'hard' : 'normal'));
    state = r.state;
    actions.push(r.action);
  }
  return actions;
}

/** A game the replay refuses as one of older rules would be: it stops before its end. */
const unfinished = (seed: number) => play(seed).slice(0, 2);
const claim = { days: 3, unitsLost: 0 };

async function setUp() {
  let saved: LocalData | null = null;
  const clock = { now: Date.UTC(2026, 11, 24, 12) };
  const service = new LocalService({ load: () => (saved ? structuredClone(saved) : null), save: (d) => (saved = structuredClone(d)) }, { seed: () => 5, now: () => new Date(clock.now) });
  const ann = await service.verifyCode('ann@example.com', '1');
  const map = await service.publish(duel(), { description: '', tags: [] });
  const device = (key: string, more: Partial<DeviceRun> = {}): DeviceRun => ({ key, mapId: map.id, version: 1, level: 'normal', seed: 5, aiRevision: AI_REVISION, playedAt: '2026-12-20T10:00:00.000Z', ...more });
  return { s: service, ann, map, device, clock, data: () => saved! };
}

describe('LocalService device games', () => {
  it('registers a game once per key and player, with the device seed, then ranks it like another', async () => {
    const { s, map, device } = await setUp();
    const ticket = await s.startDeviceRun(device('k1', { seed: 9 }));
    expect(ticket).toEqual({ runId: ticket.runId, mapId: map.id, version: 1, seed: 9, level: 'normal', aiRevision: AI_REVISION });
    // The same key again, whatever else is sent: the same run.
    expect(await s.startDeviceRun(device('k1', { seed: 10, version: 7 }))).toEqual(ticket);
    await s.submitRun({ runId: ticket.runId, cos: [null], actions: play(9), timeMs: 5, rules: RULES_REVISION });
    expect(await s.startDeviceRun(device('k1'))).toEqual(ticket);
    expect(await s.leaderboard(map.id, 'normal')).toMatchObject([{ rank: 1, at: '2026-12-20T10:00:00.000Z', verified: true }]);
    await s.verifyCode('bob@example.com', '1');
    expect((await s.startDeviceRun(device('k1'))).runId).not.toBe(ticket.runId);
  });

  it('refuses a map that is gone or changed, and more than a day’s worth of games', async () => {
    const { s, device, clock } = await setUp();
    await expect(s.startDeviceRun(device('a', { mapId: 'nope' }))).rejects.toMatchObject({ code: 'notFound' });
    await expect(s.startDeviceRun(device('a', { version: 2 }))).rejects.toMatchObject({ code: 'invalid', reason: 'version' });
    for (let i = 0; i < 100; i++) await s.startDeviceRun(device(`k${i}`));
    await expect(s.startDeviceRun(device('one-more'))).rejects.toMatchObject({ code: 'invalid', reason: 'tooMany' });
    // Missions are counted apart, a key already registered still answers, and the next day starts afresh.
    const mission = { key: 'm', missionId: 'aw2:140', level: 'normal' as const, seed: 5, aiRevision: AI_REVISION, playedAt: 'not a date' };
    expect(await s.startDeviceMissionRun(mission)).toMatchObject({ missionId: 'aw2:140', seed: 5 });
    expect(await s.startDeviceRun(device('k0'))).toMatchObject({ seed: 5 });
    clock.now += 25 * 3600_000;
    await expect(s.startDeviceRun(device('one-more'))).resolves.toMatchObject({ seed: 5 });
  });
});

describe('LocalService games of older rules', () => {
  it('keeps as not verified the claim of a game the rules changed under, after every verified line', async () => {
    const { s, map, data } = await setUp();
    const t = await s.startRun(map.id, 'normal');
    expect(await s.submitRun({ runId: t.runId, cos: [null], actions: unfinished(5), timeMs: 4, claim })).toEqual({ ok: false, reason: 'unverified' });
    await expect(s.submitRun({ runId: t.runId, cos: [null], actions: [], timeMs: 4 })).rejects.toMatchObject({ reason: 'submitted' });
    expect(data().runs[t.runId]).toMatchObject({ status: 'unverified', claim });
    expect(await s.leaderboard(map.id, 'normal')).toMatchObject([{ rank: 1, days: 3, unitsLost: 0, timeMs: 4, verified: false }]);
    // Bob's verified game, slower than Ann's claim, comes first.
    await s.verifyCode('bob@example.com', '1');
    const b = await s.startRun(map.id, 'normal');
    expect(await s.submitRun({ runId: b.runId, cos: [null], actions: play(5), timeMs: 100 })).toMatchObject({ ok: true, rank: 1 });
    expect((await s.leaderboard(map.id, 'normal')).map((e) => [e.rank, e.player.name, e.verified])).toEqual([[1, 'bob', true], [2, 'ann', false]]);
    // Once Ann has a verified game, her claim no longer shows.
    await s.verifyCode('ann@example.com', '1');
    const again = await s.startRun(map.id, 'normal');
    await s.submitRun({ runId: again.runId, cos: [null], actions: play(5), timeMs: 200 });
    expect((await s.leaderboard(map.id, 'normal')).map((e) => [e.player.name, e.verified])).toEqual([['bob', true], ['ann', true]]);
  });

  it('rejects the same game under the current rules or without a claim, and leaves one from newer rules open', async () => {
    const { s, map, data } = await setUp();
    const send = async (more: object) => {
      const t = await s.startRun(map.id, 'normal');
      return { t, res: s.submitRun({ runId: t.runId, cos: [null], actions: unfinished(5), timeMs: 4, ...more }) };
    };
    expect(await (await send({ claim, rules: RULES_REVISION })).res).toEqual({ ok: false, reason: 'unfinished' });
    expect(await (await send({})).res).toEqual({ ok: false, reason: 'unfinished' });
    for (const [more, reason] of [[{ claim, rules: RULES_REVISION + 1 }, 'serverOlder'], [{ claim: { days: 0, unitsLost: 0 } }, 'claim']] as const) {
      const { t, res } = await send(more);
      await expect(res).rejects.toMatchObject({ code: 'invalid', reason });
      expect(data().runs[t.runId]!.status).toBe('started');
    }
    expect(await s.leaderboard(map.id, 'normal')).toEqual([]);
  });

  it('shows a not verified mission line whatever its content and computer player were', async () => {
    const { s } = await setUp();
    const content: MissionContent = { id: 'aw2:140', game: 'aw2', group: 'campaign', rank: { par: 4 }, map: duel(), coChoice: [0], reader: 19 };
    const t = await s.startDeviceMissionRun({ key: 'k', missionId: 'aw2:140', level: 'hard', seed: 5, aiRevision: 0, playedAt: '2026-12-01T00:00:00Z' });
    const res = await s.submitMissionRun({ runId: t.runId, mission: content, cos: ['aw2:andy'], actions: [], timeMs: 7, claim: { ...claim, score: 250, rank: 'A' } });
    expect(res).toEqual({ ok: false, reason: 'unverified' });
    expect(await s.missionLeaderboard('aw2:140', 'hard', { mapHash: '0'.repeat(64) })).toMatchObject([{ position: 1, score: 250, rank: 'A', days: 3, verified: false }]);
    expect(await s.missionLeaderboard('aw2:140', 'hard', { fixBugs: true })).toEqual([]);
    expect(await s.missionLeaderboard('aw2:140', 'normal')).toEqual([]);
  });
});

describe('LocalService old records', () => {
  const record: OldRecord = { missionId: 'aw2:140', score: 200, rank: 'B', days: 9, unitsLost: 2, timeMs: 500, at: '2026-11-01T00:00:00.000Z' };

  it('keeps one line per player and mission, the best, on the Normal board of the original only', async () => {
    const { s, ann, data } = await setUp();
    await s.sendOldRecords([record, { ...record, missionId: 'nope' }, { ...record, score: 1000 }, { ...record, at: 'x' }]);
    await s.sendOldRecords([{ ...record, score: 150 }]);
    await s.sendOldRecords([{ ...record, score: 260, rank: 'A' }]);
    expect(Object.values(data().oldRecords![ann.id]!)).toEqual([{ ...record, score: 260, rank: 'A' }]);
    expect(await s.missionLeaderboard('aw2:140', 'normal')).toEqual([{ position: 1, player: { id: ann.id, name: 'ann' }, score: 260, rank: 'A', days: 9, unitsLost: 2, timeMs: 500, at: record.at, verified: false }]);
    expect(await s.missionLeaderboard('aw2:140', 'hard')).toEqual([]);
    expect(await s.missionLeaderboard('aw2:140', 'normal', { fixBugs: true })).toEqual([]);
    await s.deleteAccount();
    expect(data().oldRecords).toEqual({});
    await expect(s.sendOldRecords([record])).rejects.toMatchObject({ code: 'signedOut' });
  });
});
