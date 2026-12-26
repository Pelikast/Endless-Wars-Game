import { describe, expect, it } from 'vitest';
import { AI_REVISION, nextAiAction, type AiLevel } from '@awm/ai';
import type { Action, MapDef } from '@awm/engine';
import { readFileSync } from 'node:fs';
import { asJsonb } from './jsonb.js';
import { checkPublish, isCoList, replayRanked, LocalService, MAX_MAP_CHARS, PUBLISH_LIMITS, OnlineError, playAction, rankedSetup, startGame, verifyRun, type LocalData, type RunCheckpoint } from '../src/index.js';

const P = { terrain: 'plain' as const };
/** 6x5 plains, an HQ each; two tanks against an infantry across the map: a ranked game lasts a few days. */
function duel(): MapDef {
  const tiles = Array.from({ length: 30 }, () => ({ ...P }));
  tiles[0] = { terrain: 'hq', owner: 0 } as never;
  tiles[29] = { terrain: 'hq', owner: 1 } as never;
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

/** Plays a ranked game, the person's moves chosen by the computer too. */
function playRanked(map: MapDef, seed: number, level: AiLevel, aiRevision = AI_REVISION) {
  const setup = rankedSetup('m', map, seed, level, aiRevision, [null]);
  let { rules, state } = startGame(setup);
  const actions: Action[] = [];
  /** Indices of the computer's own actions. */
  const computer: number[] = [];
  for (let n = 0; n < 2000 && state.winnerTeam === null; n++) {
    if (state.current !== 0) computer.push(n);
    const r = playAction(state, rules, nextAiAction(state, rules, state.current === 0 ? 'hard' : level));
    state = r.state;
    actions.push(r.action);
  }
  return { actions, state, computer };
}

const river = () => JSON.parse(readFileSync(new URL('../../../apps/web/src/maps/river.json', import.meta.url), 'utf8')) as MapDef;

describe('server checks', () => {
  it('bounds the CO lists a submitted game carries before they are stored', () => {
    expect(isCoList(['awds:andy', null])).toBe(true);
    expect(isCoList([])).toBe(true);
    // The submit-run function stored any list of 16 entries: 16 huge values filled the database.
    expect(isCoList(['x'.repeat(1_000_000)])).toBe(false);
    expect(isCoList([{ junk: 'x'.repeat(1000) }])).toBe(false);
    expect(isCoList([[], 1])).toBe(false);
    expect(isCoList(Array.from({ length: 17 }, () => null))).toBe(false);
    expect(isCoList('awds:andy')).toBe(false);
    expect(isCoList(null)).toBe(false);
  });

  it('accepts a good map and explains a refusal', () => {
    expect(checkPublish(duel()).ok).toBe(true);
    // Dialogue from a ROM never leaves the device; the author's own does.
    const own = { when: { type: 'start' }, lines: [{ face: 'awds:jake', text: 'Mine.' }] } as const;
    const talk = checkPublish({ ...duel(), dialogues: [own, { ...own, rom: true }] });
    expect(talk.ok && talk.value.dialogues).toEqual([own]);
    const romOnly = checkPublish({ ...duel(), dialogues: [{ ...own, rom: true }] });
    expect(romOnly.ok && romOnly.value.dialogues).toBeUndefined();
    expect(checkPublish({ ...duel(), name: ' ' })).toMatchObject({ ok: false, reason: 'noName' });
    expect(checkPublish('{oops')).toMatchObject({ ok: false, reason: 'file.notJson' });
    const oneTeam = { ...duel(), players: [{ army: 'orangeStar', team: 0 }, { army: 'blueMoon', team: 0 }] };
    expect(checkPublish(oneTeam)).toMatchObject({ ok: false, reason: 'issue.oneTeam' });
    expect(checkPublish({ ...duel(), rules: { base: 'aw2', custom: { general: { luck: 'nonsense' } } } })).toMatchObject({ ok: false, reason: 'file.rules' });
  });

  it('refuses a malformed objective as an incomplete one instead of failing (a capture without tiles threw)', () => {
    const checked = checkPublish({ ...duel(), objectives: [{ type: 'capture', player: 0 }] });
    expect(checked.ok && checked.value.objectives).toEqual([]);
    expect(checkPublish({ ...duel(), objectives: [{ type: 'capture', player: 0, tiles: [] }] })).toMatchObject({ ok: false, reason: 'issue.objective' });
  });

  it('bounds the size of a published map', () => {
    const reasonOf = (map: unknown) => {
      const c = checkPublish(map);
      return c.ok ? 'ok' : c.reason;
    };
    const big = { ...duel(), description: 'x'.repeat(MAX_MAP_CHARS) };
    expect(checkPublish(big)).toEqual({ ok: false, reason: 'size' });
    expect(checkPublish(JSON.stringify(big))).toEqual({ ok: false, reason: 'size' });
    const m = duel();
    // More units than tiles (one per tile at most, as the editor places them).
    const crowd = { ...m, units: Array.from({ length: 31 }, () => ({ ...m.units[0]! })) };
    expect(reasonOf(crowd)).toBe('size');
    const event = { day: 2, units: [{ type: 'infantry', owner: 1, x: 5, y: 1 }] };
    const lists = {
      events: Array.from({ length: PUBLISH_LIMITS.events + 1 }, () => event),
      structures: Array.from({ length: PUBLISH_LIMITS.structures + 1 }, () => ({ type: 'minicannon', x: 2, y: 2 })),
      objectives: Array.from({ length: PUBLISH_LIMITS.objectives + 1 }, () => ({ type: 'destroySeams', player: 0 })),
      dialogues: Array.from({ length: PUBLISH_LIMITS.scenes + 1 }, () => ({ when: { type: 'start' }, lines: [{ face: 'awds:jake', text: 'Hi' }] })),
    };
    for (const [k, v] of Object.entries(lists)) {
      expect(reasonOf({ ...m, [k]: v }), k).toBe('size');
      expect(reasonOf({ ...m, [k]: v.slice(1) }), k).not.toBe('size');
    }
    const manyEventUnits = Array.from({ length: 26 }, () => ({ day: 2, units: Array.from({ length: 100 }, () => event.units[0]!) }));
    expect(reasonOf({ ...m, events: manyEventUnits })).toBe('size');
  });

  it("publishes a map's computer-player settings (rule numbers, not assets)", () => {
    const m = duel();
    m.units[2] = { ...m.units[2]!, aiOrder: 8, aiTarget: { x: 4, y: 0 }, aiRoamsFar: true };
    const checked = checkPublish({ ...m, aiProfileSet: 38 });
    expect(checked.ok && checked.value.units[2]).toEqual(m.units[2]);
    expect(checked.ok && checked.value.aiProfileSet).toBe(38);
    m.units[2] = { ...m.units[2]!, aiOrder: 12 };
    expect(checkPublish(m)).toMatchObject({ ok: false, reason: 'file.units' });
  });

  it("publishes a GBA map's AI modes and army profile, which the server's replay needs without a ROM", () => {
    const m = duel();
    m.units[2] = { ...m.units[2]!, aiMode: 4 };
    // Made-up numbers.
    const header = { minSoldiers: 1, soldiersPerFreeProperty: 2, soldierShare: 3, mechPerDay: 4, tCopterQuota: 5, apcQuotaAirport: 6, apcQuota: 7 };
    const more = { landerQuota: 8, compositionMax: 9, footClaimDivisor: 10, tCopterClaimDivisor: 11, apcClaimDivisor: 12, propertyClaimDivisor: 13 };
    const tail = { unknown0D: 14, radiusFactor: 15, landerRadius: 16, indirectShareMax: 17, landerMinLandUnits: 18, counterMoneyMax: 19, record: 20, co: 'aw2:adder' };
    const rows = { tank: { risk: 70, careful: 30, fuel: 25, repairHp: 15, modes: [10, 30, 50, 70, 90, 95, 99], buyWeight: 12 } };
    m.players[1] = { ...m.players[1]!, co: 'aw2:adder', gbaAiProfile: { ...header, ...more, ...tail, rows } };
    const checked = checkPublish(m);
    expect(checked.ok && checked.value.units[2]!.aiMode).toBe(4);
    expect(checked.ok && checked.value.players[1]!.gbaAiProfile).toEqual(m.players[1]!.gbaAiProfile);
    m.units[2] = { ...m.units[2]!, aiMode: 10 };
    expect(checkPublish(m)).toMatchObject({ ok: false, reason: 'file.units' });
  });

  it('replays a ranked game and scores it', () => {
    const { actions, state } = playRanked(duel(), 5, 'normal');
    expect(state.winnerTeam).toBe(0);
    const r = verifyRun('m', duel(), 5, 'normal', AI_REVISION, { cos: [null], actions });
    expect(r).toMatchObject({ ok: true, value: { won: true, days: state.day } });
  });

  it('replays each run with the AI revision it started with (0: Dual Strike at Normal, 1: the GBA AI on AW1/AW2 maps)', () => {
    // An Artillery the GBA AI keeps in place (mode 0) until something comes in range; Dual Strike's moves it.
    const guarded = duel();
    guarded.units.push({ type: 'artillery', owner: 1, x: 5, y: 1, aiMode: 0 });
    const old = playRanked(guarded, 5, 'normal', 0);
    expect(verifyRun('m', guarded, 5, 'normal', 0, { cos: [null], actions: old.actions })).toMatchObject({ ok: true });
    expect(verifyRun('m', guarded, 5, 'normal', AI_REVISION, { cos: [null], actions: old.actions })).toMatchObject({ ok: false, reason: 'aiMismatch' });
    expect(verifyRun('m', guarded, 5, 'normal', AI_REVISION + 1, { cos: [null], actions: old.actions })).toMatchObject({ ok: false, reason: 'aiRevision' });
  });

  it('replays a drop onto a unit hidden by fog: it stays aboard and nothing is refused', () => {
    // An APC drives three tiles east and drops north, where a Tank it could not see stands.
    const map: MapDef = { ...duel(), fog: true, units: [{ type: 'apc', owner: 0, x: 0, y: 4, cargo: [{ type: 'infantry' }] }, { type: 'tank', owner: 1, x: 3, y: 3 }] };
    const setup = rankedSetup('m', map, 5, 'normal', AI_REVISION, [null]);
    const { rules, state } = startGame(setup);
    const [apc] = state.units;
    const order: Action = { type: 'move', unit: apc!.id, path: [[1, 4], [2, 4], [3, 4]], then: { type: 'unload', drops: [{ unit: apc!.cargo[0]!, x: 3, y: 3 }] } };
    const played = playAction(state, rules, order);
    expect(played).toMatchObject({ trapped: true, action: order });
    const aboard: number[] = [];
    const replayed = replayRanked(setup, 'normal', AI_REVISION, [order, { type: 'resign' }], {}, (_owners, _events, s) => aboard.push(s.units.find((u) => u.id === apc!.id)?.cargo.length ?? 0));
    expect(replayed).toMatchObject({ ok: true });
    expect(aboard[0]).toBe(1);
  });

  it('refuses a weakened computer, illegal actions, another seed and unfinished games', () => {
    // A city next to the computer's soldier, so that it has a move to make.
    const withCity = duel();
    withCity.tiles[4] = { terrain: 'city' };
    const { actions, computer } = playRanked(withCity, 5, 'normal');
    expect(actions.length).toBeGreaterThan(3);
    expect(verifyRun('m', withCity, 5, 'normal', AI_REVISION, { cos: [null], actions: actions.slice(0, -1) })).toMatchObject({ ok: false });
    const firstAi = computer.find((i) => actions[i]!.type !== 'endTurn') ?? -1;
    expect(firstAi).toBeGreaterThan(0);
    // The computer's first move replaced by an immediate End turn (a weakened opponent).
    const bad = [...actions];
    bad[firstAi] = { type: 'endTurn' };
    expect(verifyRun('m', withCity, 5, 'normal', AI_REVISION, { cos: [null], actions: bad.slice(0, firstAi + 1) })).toMatchObject({ ok: false, reason: 'aiMismatch' });
    const illegal: Action[] = [{ type: 'move', unit: 1, path: [[0, 4], [5, 0]], then: { type: 'wait' } }];
    expect(verifyRun('m', withCity, 5, 'normal', AI_REVISION, { cos: [null], actions: illegal })).toMatchObject({ ok: false, reason: 'illegal' });
    expect(verifyRun('m', withCity, 5, 'normal', AI_REVISION, { cos: ['aw2:nobody'], actions })).toMatchObject({ ok: false, reason: 'co' });
    expect(verifyRun('m', withCity, 5, 'normal', AI_REVISION, { cos: [null], actions: [] })).toMatchObject({ ok: false, reason: 'unfinished' });
    // Malformed actions and CO names are refused with a reason, never thrown (the server must always answer).
    for (const a of [{ type: 'move' }, { type: 'move', unit: 1, path: 5, then: { type: 'attack' } }]) {
      expect(verifyRun('m', withCity, 5, 'normal', AI_REVISION, { cos: [null], actions: [a as never] })).toMatchObject({ ok: false, reason: 'illegal' });
    }
    for (const co of ['constructor', '__proto__', 'toString']) {
      expect(verifyRun('m', withCity, 5, 'normal', AI_REVISION, { cos: [co], actions })).toMatchObject({ ok: false, reason: 'co' });
      expect(verifyRun('m', withCity, 5, 'normal', AI_REVISION, { cos: [null], tagCos: [co], actions })).toMatchObject({ ok: false, reason: 'co' });
    }
  });

  it('carries a long replay on from its checkpoint, through JSON as the server keeps it', () => {
    const map = river();
    const { actions } = playRanked(map, 3, 'normal');
    const whole = verifyRun('m', map, 3, 'normal', AI_REVISION, { cos: [null], actions });
    expect(whole.ok).toBe(true);
    let from: RunCheckpoint | undefined;
    let r: ReturnType<typeof verifyRun>;
    let calls = 0;
    do {
      // Every call is already past its deadline: it still plays a few actions.
      r = verifyRun('m', map, 3, 'normal', AI_REVISION, { cos: [null], actions }, { deadline: -1, ...(from ? { from } : {}) });
      if (!r.ok && r.reason === 'timeout' && 'checkpoint' in r) from = JSON.parse(JSON.stringify(r.checkpoint));
      calls++;
    } while (!r.ok && r.reason === 'timeout' && calls < 1000);
    expect(calls).toBeGreaterThan(2);
    expect(r).toEqual(whole);
  });

  it('looks at the clock before every action but the first of a call, which it always plays', () => {
    const { actions } = playRanked(duel(), 5, 'normal');
    const stop = (from?: RunCheckpoint) => {
      const r = verifyRun('m', duel(), 5, 'normal', AI_REVISION, { cos: [null], actions }, { deadline: 0, now: () => 1, ...(from ? { from } : {}) });
      if (r.ok || !('checkpoint' in r)) throw new Error('the replay did not stop');
      return r.checkpoint;
    };
    const first = stop();
    expect(first.index).toBe(1);
    expect(stop(first).index).toBe(2);
  });

  it('resumes a replay whose checkpoint and actions came back from a jsonb column, keys reordered', () => {
    const map = river();
    const { actions } = playRanked(map, 3, 'normal');
    const whole = verifyRun('m', map, 3, 'normal', AI_REVISION, { cos: [null], actions });
    const stopped = verifyRun('m', map, 3, 'normal', AI_REVISION, { cos: [null], actions }, { deadline: 0, now: () => 1 });
    if (stopped.ok || !('checkpoint' in stopped)) throw new Error('the replay did not stop');
    const stored = asJsonb(actions);
    expect(JSON.stringify(stored)).not.toBe(JSON.stringify(actions));
    const resumed = verifyRun('m', map, 3, 'normal', AI_REVISION, { cos: [null], actions: stored }, { from: asJsonb(stopped.checkpoint) });
    expect(resumed).toEqual(whole);
    expect(resumed.ok).toBe(true);
  });
});

describe('LocalService', () => {
  const store = () => {
    let saved: LocalData | null = null;
    return { load: () => (saved ? structuredClone(saved) : null), save: (d: LocalData) => (saved = structuredClone(d)) };
  };

  it('signs in, publishes, searches, rates and ranks', async () => {
    const storage = store();
    const seeds = [5, 5, 5];
    const s = new LocalService(storage, { seed: () => seeds.shift()! });
    await expect(s.publish(duel(), { description: '', tags: [] })).rejects.toBeInstanceOf(OnlineError);
    await s.verifyCode('Ann@example.com', '123456');
    expect(s.user()?.name).toBe('Ann');
    await expect(s.publish({ ...duel(), name: '' }, { description: '', tags: [] })).rejects.toMatchObject({ code: 'invalid', reason: 'noName' });
    const pub = await s.publish(duel(), { description: 'Two tanks', tags: ['Quick', 'quick', ' small map '] });
    expect(pub.tags).toEqual(['quick', 'small-map']);
    expect((await s.search({ text: 'tanks' })).map((m) => m.id)).toEqual([pub.id]);
    expect(await s.search({ text: 'nothing' })).toEqual([]);
    await expect(s.rate(pub.id, { fun: 5 })).rejects.toMatchObject({ reason: 'ownMap' });

    await s.verifyCode('bob@example.com', 'x');
    await s.rate(pub.id, { fun: 4, looks: 2 });
    await expect(s.rate(pub.id, { fun: 9 })).rejects.toMatchObject({ reason: 'rating' });
    await s.report(pub.id, 'spam');
    await s.report(pub.id, 'spam again');
    expect(storage.load()!.reports).toEqual([{ map: pub.id, user: s.user()!.id, reason: 'spam' }]);
    const ticket = await s.startRun(pub.id, 'normal');
    const { actions } = playRanked(duel(), ticket.seed, 'normal');
    const res = await s.submitRun({ runId: ticket.runId, cos: [null], actions, timeMs: 60000 });
    expect(res).toMatchObject({ ok: true, rank: 1 });
    await expect(s.submitRun({ runId: ticket.runId, cos: [null], actions, timeMs: 1 })).rejects.toMatchObject({ reason: 'submitted' });
    const board = await s.leaderboard(pub.id, 'normal');
    expect(board).toHaveLength(1);
    expect(board[0]).toMatchObject({ rank: 1, player: { name: 'bob' }, timeMs: 60000 });
    expect(await s.leaderboard(pub.id, 'hard')).toEqual([]);

    // Saved and read back; a new version restarts the leaderboard.
    const again = new LocalService(storage);
    expect(again.user()?.name).toBe('bob');
    const got = await again.get(pub.id);
    expect(got).toMatchObject({ plays: 1, ratings: 1, averages: { fun: 4, looks: 2, balance: null } });
    await again.verifyCode('ann@example.com', '1');
    await expect(again.unpublish('nope')).rejects.toMatchObject({ code: 'notFound' });
    const v2 = await again.publish(duel(), { description: 'v2', tags: [] }, pub.id);
    expect(v2.version).toBe(2);
    expect(await again.leaderboard(pub.id, 'normal')).toEqual([]);
  });

  it('ranks the variant with the original game\'s bugs fixed apart, and keeps the original\'s calls as they were', async () => {
    const s = new LocalService(store(), { seed: () => 5 });
    await s.verifyCode('ann@example.com', '1');
    const pub = await s.publish(duel(), { description: '', tags: [] });
    await s.verifyCode('bob@example.com', '1');
    const original = await s.startRun(pub.id, 'normal');
    expect(original.fixBugs).toBeUndefined();
    const fixed = await s.startRun(pub.id, 'normal', true);
    expect(fixed.fixBugs).toBe(true);
    const play = (seed: number, fixBugs: boolean) => {
      let { rules, state } = startGame({ ...rankedSetup('m', duel(), seed, 'normal', AI_REVISION, [null], undefined, fixBugs), mapId: 'm' });
      const actions: Action[] = [];
      for (let n = 0; n < 2000 && state.winnerTeam === null; n++) {
        const r = playAction(state, rules, nextAiAction(state, rules, state.current === 0 ? 'hard' : 'normal'));
        state = r.state;
        actions.push(r.action);
      }
      return actions;
    };
    expect(await s.submitRun({ runId: fixed.runId, cos: [null], actions: play(fixed.seed, true), timeMs: 10 })).toMatchObject({ ok: true, rank: 1 });
    expect(await s.leaderboard(pub.id, 'normal')).toEqual([]);
    expect(await s.leaderboard(pub.id, 'normal', 50, true)).toHaveLength(1);
    expect(await s.submitRun({ runId: original.runId, cos: [null], actions: play(original.seed, false), timeMs: 10 })).toMatchObject({ ok: true, rank: 1 });
    expect(await s.leaderboard(pub.id, 'normal')).toHaveLength(1);
    expect(await s.leaderboard(pub.id, 'normal', 50, true)).toHaveLength(1);
  });

  it('starts a game with the variant on its state only when asked, and replays it as asked', () => {
    const plain = startGame(rankedSetup('m', duel(), 5, 'normal', AI_REVISION, [null]));
    expect('fixBugs' in plain.state).toBe(false);
    const fixed = startGame(rankedSetup('m', duel(), 5, 'normal', AI_REVISION, [null], undefined, true));
    expect(fixed.state.fixBugs).toBe(true);
    // A checkpoint carries the state of the run it came from; the run's own variant decides on resuming.
    const resumedFixed = replayRanked(rankedSetup('m', duel(), 5, 'normal', AI_REVISION, [null], undefined, true), 'normal', AI_REVISION, [], { from: { index: 0, state: plain.state } });
    expect(resumedFixed).toMatchObject({ ok: false, reason: 'unfinished' });
    expect(plain.state.fixBugs).toBe(true);
    const resumedPlain = replayRanked(rankedSetup('m', duel(), 5, 'normal', AI_REVISION, [null]), 'normal', AI_REVISION, [], { from: { index: 0, state: fixed.state } });
    expect(resumedPlain).toMatchObject({ ok: false, reason: 'unfinished' });
    expect('fixBugs' in fixed.state).toBe(false);
  });

  it('never replays a ranked game with the mission’s luck lock switched off', () => {
    const map: MapDef = { ...duel(), luckLock: { day: 1, player: 0 } };
    const ranked = rankedSetup('m', map, 5, 'normal', AI_REVISION, [null]);
    expect(ranked).not.toHaveProperty('luckLockOff');
    const off = { ...ranked, luckLockOff: true };
    expect(startGame(off).state.luckLockOff).toBe(true);
    let replayed: boolean | undefined;
    replayRanked(off, 'normal', AI_REVISION, [{ type: 'endTurn' }], {}, (_owners, _events, state) => (replayed = 'luckLockOff' in state));
    expect(replayed).toBe(false);
    // A checkpoint's state is no way in either.
    const carried = startGame(off).state;
    replayRanked(ranked, 'normal', AI_REVISION, [], { from: { index: 0, state: carried } });
    expect('luckLockOff' in carried).toBe(false);
  });

  it("deletes an account: the player's own data goes, their maps stay with no author", async () => {
    const storage = store();
    const s = new LocalService(storage, { seed: () => 5 });
    const win = async (mapId: string) => {
      const ticket = await s.startRun(mapId, 'normal');
      expect(await s.submitRun({ runId: ticket.runId, cos: [null], actions: playRanked(duel(), ticket.seed, 'normal').actions, timeMs: 1000 })).toMatchObject({ ok: true });
    };
    await s.verifyCode('bob@example.com', '1');
    const bobs = await s.publish({ ...duel(), name: 'Bob Bay' }, { description: '', tags: [] });
    const ann = await s.verifyCode('ann@example.com', '1');
    const anns = await s.publish({ ...duel(), name: 'Ann Atoll' }, { description: '', tags: [] });
    await s.rate(bobs.id, { fun: 5 });
    await s.report(bobs.id, 'ann');
    await win(bobs.id);
    await s.startMissionRun('aw1:7', 'normal');
    await s.putSave({ slot: 'records', revision: 1, format: 1, data: {} });
    await s.verifyCode('bob@example.com', '1');
    await s.rate(anns.id, { fun: 2 });
    await win(anns.id);
    await s.verifyCode('ann@example.com', '1');

    const seen: unknown[] = [];
    s.onUserChange((p) => seen.push(p));
    await s.deleteAccount();
    expect(s.user()).toBeNull();
    expect(seen).toEqual([null]);
    const kept = storage.load()!;
    expect(kept.profiles[ann.id]).toBeUndefined();
    expect(Object.values(kept.runs).filter((r) => r.user === ann.id)).toEqual([]);
    expect(Object.values(kept.missionRuns ?? {}).filter((r) => r.user === ann.id)).toEqual([]);
    expect(kept.reports).toEqual([]);
    expect(kept.saves?.[ann.id]).toBeUndefined();
    // Her map is still listed and playable, with no author; Bob's leaderboard and mark on it stay.
    const [listed] = await s.search({ text: 'atoll' });
    expect(listed).toMatchObject({ id: anns.id, owner: null, ratings: 1 });
    expect(await s.search({ text: 'ann' })).toHaveLength(1);
    expect((await s.get(anns.id))?.map.name).toBe('Ann Atoll');
    expect((await s.leaderboard(anns.id, 'normal')).map((e) => e.player.name)).toEqual(['bob']);
    // She left Bob's map: no mark, no score.
    expect(await s.get(bobs.id)).toMatchObject({ ratings: 0, owner: { name: 'bob' } });
    expect(await s.leaderboard(bobs.id, 'normal')).toEqual([]);

    // A second call needs an account; the same e-mail address later makes a new one, which owns nothing.
    await expect(s.deleteAccount()).rejects.toMatchObject({ code: 'signedOut' });
    const anew = await s.verifyCode('ann@example.com', '1');
    expect(anew.id).not.toBe(ann.id);
    expect(await s.listSaves()).toEqual([]);
    await expect(s.unpublish(anns.id)).rejects.toMatchObject({ code: 'notOwner' });
  });
});
