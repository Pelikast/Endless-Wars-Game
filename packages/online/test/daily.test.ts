import { describe, expect, it } from 'vitest';
import { AI_REVISION, nextAiAction } from '@awm/ai';
import type { Action, MapDef } from '@awm/engine';
import {
  addDays,
  challengeDay,
  challengeIsOpen,
  challengeOpening,
  checkChallenge,
  isDay,
  LocalService,
  nextOpening,
  planStock,
  playAction,
  rankedSetup,
  startGame,
  stockStatus,
  SupabaseService,
  verifyRun,
  type LocalData,
} from '../src/index.js';

const at = (iso: string) => new Date(iso);

/** 6x5 plains, an HQ each; two tanks against an infantry, both COs set: a challenge of a few days. */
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
    players: [{ army: 'orangeStar', co: 'aw2:andy' }, { army: 'blueMoon', ai: true, co: 'aw2:olaf' }],
    rules: { base: 'aw2' },
  };
}

/** A won game on `map` as the person with their map's CO, their moves chosen by the computer. */
function play(map: MapDef, seed: number): Action[] {
  let { rules, state } = startGame(rankedSetup('m', map, seed, 'easy', AI_REVISION, [map.players[0]!.co ?? null]));
  const actions: Action[] = [];
  for (let n = 0; n < 2000 && state.winnerTeam === null; n++) {
    const r = playAction(state, rules, nextAiAction(state, rules, state.current === 0 ? 'hard' : 'easy'));
    state = r.state;
    actions.push(r.action);
  }
  return actions;
}

describe('the day of the challenge', () => {
  it('turns at 4:00 in Paris, winter and summer time', () => {
    expect(challengeDay(at('2027-01-15T02:59:59Z'))).toBe('2027-01-14');
    expect(challengeDay(at('2027-01-15T03:00:00Z'))).toBe('2027-01-15');
    expect(challengeDay(at('2027-07-15T01:59:59Z'))).toBe('2027-07-14');
    expect(challengeDay(at('2027-07-15T02:00:00Z'))).toBe('2027-07-15');
    // The evening of the last day of a year is already the new year in Paris, not yet its challenge.
    expect(challengeDay(at('2026-12-31T23:30:00Z'))).toBe('2026-12-31');
  });

  it('opens at that instant, the days the clocks change included', () => {
    expect(challengeOpening('2027-01-15').toISOString()).toBe('2027-01-15T03:00:00.000Z');
    expect(challengeOpening('2027-07-15').toISOString()).toBe('2027-07-15T02:00:00.000Z');
    expect(challengeOpening('2027-03-28').toISOString()).toBe('2027-03-28T02:00:00.000Z');
    expect(challengeOpening('2027-10-31').toISOString()).toBe('2027-10-31T03:00:00.000Z');
    expect(challengeIsOpen('2027-07-15', at('2027-07-15T01:59:59Z'))).toBe(false);
    expect(challengeIsOpen('2027-07-15', at('2027-07-15T02:00:00Z'))).toBe(true);
  });

  it('gives the next opening', () => {
    expect(nextOpening(at('2027-01-15T02:00:00Z')).toISOString()).toBe('2027-01-15T03:00:00.000Z');
    expect(nextOpening(at('2027-01-15T03:00:00Z')).toISOString()).toBe('2027-01-16T03:00:00.000Z');
    // 23 hours from one challenge to the next when summer time begins.
    expect(nextOpening(at('2027-03-27T03:00:00Z')).toISOString()).toBe('2027-03-28T02:00:00.000Z');
  });

  it('reads days', () => {
    expect([isDay('2027-02-28'), isDay('2027-02-29'), isDay('2027-13-01'), isDay('2027-1-1'), isDay(null)]).toEqual([true, false, false, false, false]);
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });
});

describe('the stock of challenges', () => {
  it('takes one person against one computer, both with a CO', () => {
    expect(checkChallenge(duel()).ok).toBe(true);
    const players = duel().players;
    const reasonOf = (changed: MapDef['players']) => checkChallenge({ ...duel(), players: changed });
    expect(reasonOf([players[0]!, { ...players[1]!, ai: false }])).toEqual({ ok: false, reason: 'challenge.players' });
    expect(reasonOf([{ ...players[0]!, ai: true }, players[1]!])).toEqual({ ok: false, reason: 'challenge.players' });
    expect(reasonOf([players[0]!, players[1]!, { army: 'greenEarth', ai: true, co: 'aw2:eagle' }])).toMatchObject({ ok: false });
    expect(reasonOf([players[0]!, { army: 'blueMoon', ai: true }])).toEqual({ ok: false, reason: 'challenge.co' });
    // A map that could not be published.
    expect(checkChallenge({ ...duel(), name: ' ' })).toMatchObject({ ok: false, reason: 'noName' });
  });

  it('gives each map its day in order, and never replaces one already stocked', () => {
    const maps = [duel(), { ...duel(), name: 'Two' }, { ...duel(), name: 'Three' }];
    const plan = planStock(maps, '2027-12-31', new Set(['2028-01-01']));
    expect(plan.add.map((e) => [e.day, e.map.name])).toEqual([['2027-12-31', 'Duel'], ['2028-01-02', 'Three']]);
    expect(plan.kept).toEqual(['2028-01-01']);
    expect(plan.refused).toEqual([]);
    expect(planStock([duel(), { nonsense: true }], '2027-01-01').refused).toEqual([{ index: 1, reason: 'file.version' }]);
  });

  it('counts what is left', () => {
    const days = ['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-05'];
    expect(stockStatus(days, '2027-01-02')).toEqual({ left: 2, last: '2027-01-05', missing: '2027-01-04' });
    expect(stockStatus(days, '2027-01-05')).toEqual({ left: 0, last: '2027-01-05', missing: '2027-01-06' });
    expect(stockStatus(days, '2027-02-01')).toEqual({ left: 0, last: null, missing: '2027-02-01' });
  });
});

describe('a ranked game on a challenge', () => {
  it('is replayed with the COs of the map only, in the original variant', () => {
    const map = duel();
    const actions = play(map, 5);
    const sub = { cos: ['aw2:andy', 'aw2:olaf'], actions };
    const verify = (cos: (string | null)[], extra: { tagCos?: (string | null)[]; fixBugs?: boolean } = {}) =>
      verifyRun('m', map, 5, 'easy', AI_REVISION, { cos, actions, ...(extra.tagCos ? { tagCos: extra.tagCos } : {}) }, { challenge: true, fixBugs: extra.fixBugs });
    expect(verify(sub.cos)).toMatchObject({ ok: true, value: { won: true } });
    expect(verify(['aw2:max'])).toEqual({ ok: false, reason: 'challengeCo' });
    expect(verify([null])).toEqual({ ok: false, reason: 'challengeCo' });
    expect(verify(sub.cos, { tagCos: ['aw2:max'] })).toEqual({ ok: false, reason: 'challengeCo' });
    expect(verify(sub.cos, { fixBugs: true })).toEqual({ ok: false, reason: 'challengeVariant' });
    // A shared map leaves the CO to the player, as before.
    expect(verifyRun('m', map, 5, 'easy', AI_REVISION, { cos: [null], actions: [] })).toEqual({ ok: false, reason: 'unfinished' });
  });

  it('asks for the map’s tag partner when it has one', () => {
    const map: MapDef = { ...duel(), players: [{ army: 'orangeStar', co: 'awds:andy', tagCo: 'awds:max' }, { army: 'blueMoon', ai: true, co: 'awds:olaf' }], rules: { base: 'awds' } };
    const check = (tagCos?: (string | null)[]) => verifyRun('m', map, 5, 'easy', AI_REVISION, { cos: ['awds:andy'], tagCos, actions: [] }, { challenge: true });
    expect(check(['awds:max'])).toEqual({ ok: false, reason: 'unfinished' });
    expect(check()).toEqual({ ok: false, reason: 'challengeCo' });
    expect(check(['awds:sami'])).toEqual({ ok: false, reason: 'challengeCo' });
  });
});

describe('challenges on the device (LocalService)', () => {
  async function setUp() {
    let saved: LocalData | null = null;
    const clock = { now: at('2027-01-10T12:00:00Z') };
    const s = new LocalService({ load: () => (saved ? structuredClone(saved) : null), save: (d) => (saved = structuredClone(d)) }, { seed: () => 5, now: () => clock.now });
    const past = s.putChallenge('2027-01-09', { ...duel(), name: 'Past' });
    const today = s.putChallenge('2027-01-10', { ...duel(), name: 'Today' });
    const next = s.putChallenge('2027-01-11', { ...duel(), name: 'Next' });
    await s.verifyCode('ann@example.com', '1');
    return { s, clock, past, today, next, data: () => saved! };
  }

  it('shows nothing of one before its opening', async () => {
    const { s, clock, next } = await setUp();
    expect((await s.challenges()).map((c) => [c.name, c.dailyOn, c.owner, c.wonLevels])).toEqual([['Today', '2027-01-10', null, []], ['Past', '2027-01-09', null, []]]);
    expect(await s.get(next.id)).toBeNull();
    await expect(s.startRun(next.id, 'easy')).rejects.toMatchObject({ code: 'notFound' });
    await expect(s.startDeviceRun({ key: 'k', mapId: next.id, version: 1, level: 'easy', seed: 1, aiRevision: AI_REVISION, playedAt: clock.now.toISOString() })).rejects.toMatchObject({ code: 'notFound' });
    await expect(s.rate(next.id, { fun: 5 })).rejects.toMatchObject({ code: 'notFound' });
    await expect(s.report(next.id, 'early')).rejects.toMatchObject({ code: 'notFound' });
    await expect(s.unpublish(next.id)).rejects.toMatchObject({ code: 'notFound' });
    expect(await s.leaderboard(next.id, 'easy')).toEqual([]);
    clock.now = at('2027-01-11T02:59:00Z');
    expect((await s.challenges()).length).toBe(2);
    clock.now = at('2027-01-11T03:00:00Z');
    expect((await s.challenges())[0]).toMatchObject({ name: 'Next' });
    expect((await s.get(next.id))?.dailyOn).toBe('2027-01-11');
    expect((await s.challenges({ limit: 1, offset: 1 })).map((c) => c.name)).toEqual(['Today']);
  });

  it('is never in the search, nobody’s map, one a day', async () => {
    const { s, today } = await setUp();
    expect(await s.search({})).toEqual([]);
    expect(await s.search({ text: 'Today' })).toEqual([]);
    await expect(s.unpublish(today.id)).rejects.toMatchObject({ code: 'notOwner' });
    await expect(s.publish(duel(), { description: '', tags: [] }, today.id)).rejects.toMatchObject({ code: 'notOwner' });
    expect(() => s.putChallenge('2027-01-10', duel())).toThrow('duplicate');
    expect(() => s.putChallenge('tomorrow', duel())).toThrow('challenge.day');
    await s.rate(today.id, { fun: 4 });
    expect((await s.challenges())[0]).toMatchObject({ ratings: 1, averages: { fun: 4 } });
  });

  it('is ranked like a shared map, with the map’s COs, and marks the levels won', async () => {
    const { s, today } = await setUp();
    await expect(s.startRun(today.id, 'easy', true)).rejects.toMatchObject({ code: 'invalid', reason: 'challengeVariant' });
    const actions = play(duel(), 5);
    const refused = await s.startRun(today.id, 'easy');
    expect(await s.submitRun({ runId: refused.runId, cos: ['aw2:max'], actions, timeMs: 9 })).toEqual({ ok: false, reason: 'challengeCo' });
    const run = await s.startRun(today.id, 'easy');
    expect(await s.submitRun({ runId: run.runId, cos: ['aw2:andy', 'aw2:olaf'], actions, timeMs: 9 })).toMatchObject({ ok: true, rank: 1 });
    expect(await s.leaderboard(today.id, 'easy')).toHaveLength(1);
    expect((await s.challenges()).map((c) => c.wonLevels)).toEqual([['easy'], []]);
  });
});

describe('challenges on the server (SupabaseService)', () => {
  const row = {
    id: 'm', daily_on: '2027-01-10', name: 'Today', description: '', tags: [], base: 'aw2', custom: false, width: 6, height: 5, players: 2,
    version: 1, created_at: 'c', updated_at: 'u', plays: 3, ratings: 0, avg_fun: null, avg_balance: null, avg_looks: null, avg_difficulty: null,
  };
  const serve = (answer: (url: string, body: unknown) => [number, unknown]) => {
    const calls: { url: string; body: unknown }[] = [];
    const http = (async (url: string, init: RequestInit) => {
      const body: unknown = init.body ? JSON.parse(init.body as string) : undefined;
      calls.push({ url, body });
      const [status, data] = answer(url, body);
      return new Response(JSON.stringify(data), { status });
    }) as typeof fetch;
    return { s: new SupabaseService({ url: 'https://p.supabase.co', anonKey: 'anon' }, undefined, http), calls };
  };

  it('lists them, leaving out a row without its day', async () => {
    const { s, calls } = serve(() => [200, [{ ...row, won_levels: ['hard', 'easy', 'nonsense'] }, { ...row, daily_on: null, won_levels: null }]]);
    const list = await s.challenges({ offset: 30 });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ dailyOn: '2027-01-10', owner: null, plays: 3, wonLevels: ['easy', 'hard'] });
    expect(calls).toEqual([{ url: 'https://p.supabase.co/rest/v1/rpc/daily_challenges', body: { p_limit: 30, p_offset: 30 } }]);
  });

  it('reads a map’s day, also from a server that does not know it yet', async () => {
    const full = { ...row, owner: null, data: duel() };
    const now = serve(() => [200, [full]]);
    expect((await now.s.get('m'))?.dailyOn).toBe('2027-01-10');
    const { daily_on: _day, ...old } = full;
    const before = serve((url) => (url.includes('daily_on') ? [400, { code: '42703', message: 'column maps.daily_on does not exist' }] : [200, [old]]));
    const got = await before.s.get('m');
    expect(got?.map.name).toBe('Duel');
    expect(got?.dailyOn).toBeUndefined();
    expect(before.calls).toHaveLength(2);
  });
});
