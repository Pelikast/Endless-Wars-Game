import { describe, expect, it } from 'vitest';
import { AI_LEVELS, AI_REVISION, nextAiAction, type AiLevel } from '@awm/ai';
import { missionScore, scoringPlayer, type Action, type MapDef } from '@awm/engine';
import { readFileSync } from 'node:fs';
import { asJsonb } from './jsonb.js';
import {
  boardLevels,
  canonicalJson,
  checkMissionContent,
  compareMissionResults,
  LocalService,
  missionContentOf,
  missionHash,
  missionRunLevel,
  missionSetup,
  playAction,
  startGame,
  tallyBattle,
  verifyMissionRun,
  type GameSetup,
  type LocalData,
  type MissionCheckpoint,
  type MissionContent,
  type MissionSource,
} from '../src/index.js';

const river = () => JSON.parse(readFileSync(new URL('../../../apps/web/src/maps/river.json', import.meta.url), 'utf8')) as MapDef;

/** 6x5 plains, an HQ each; two tanks against an infantry: a mission won in a few days. */
function duel(): MapDef {
  const tiles = Array.from({ length: 30 }, () => ({ terrain: 'plain' as const }));
  return {
    formatVersion: 1,
    name: 'Duel',
    width: 6,
    height: 5,
    tiles: tiles.map((t, i) => (i === 0 ? { terrain: 'hq' as const, owner: 0 } : i === 29 ? { terrain: 'hq' as const, owner: 1 } : t)),
    units: [
      { type: 'tank', owner: 0, x: 0, y: 4 },
      { type: 'tank', owner: 0, x: 1, y: 4 },
      { type: 'infantry', owner: 1, x: 5, y: 0 },
    ],
    players: [{ army: 'orangeStar' }, { army: 'blueMoon', co: 'aw2:olaf' }],
    rules: { base: 'aw2' },
    dialogues: [{ when: { type: 'start' }, lines: [{ face: 'aw2:andy', text: 'From the ROM.' }], rom: true }],
  };
}

const source = (map = duel()): MissionSource => ({ id: 'aw2:140', game: 'aw2', group: 'campaign', map, rank: { par: 4 }, coChoice: [0], playable: true, reader: 19 });
const content = (map = duel()): MissionContent => missionContentOf(source(map))!;

/** Plays a mission game, the person's moves chosen by the computer too. */
function playMission(setup: GameSetup) {
  let { rules, state } = startGame(setup);
  const actions: Action[] = [];
  for (let n = 0; n < 3000 && state.winnerTeam === null; n++) {
    const p = state.current;
    const a: Action = nextAiAction(state, rules, setup.ai?.[p] ? setup.aiLevel?.[p] ?? 'normal' : 'hard');
    const r = playAction(state, rules, a);
    state = r.state;
    actions.push(r.action);
  }
  return { actions, state };
}

const won = (c: MissionContent, seed: number, level: AiLevel, cos: (string | null)[] = ['aw2:andy']) => {
  const setup = missionSetup(c, seed, level, AI_REVISION, cos);
  return { setup, ...playMission(setup) };
};

describe('mission content', () => {
  it('leaves out what the ROM writes (dialogues, name) and only takes ranked, playable missions', () => {
    const c = content();
    expect(c.map.dialogues).toBeUndefined();
    expect(c.map.name).toBe('');
    expect(missionContentOf({ ...source(), playable: false })).toBeNull();
    expect(missionContentOf({ ...source(), rank: undefined })).toBeNull();
    expect(missionContentOf({ ...source(), group: 'design' })).toBeNull();
    expect(missionContentOf({ ...source(), reader: undefined })).toBeNull();
    expect(missionContentOf({ ...source(), id: 'aw2:design:1' })).toBeNull();
  });

  it('keeps the turns a script plays (they change the game) and leaves out its guidance (ROM text)', async () => {
    const scriptedTurns = [{ player: 1, day: 1, orders: [{ x: 4, y: 2, path: [[3, 2]] as [number, number][] }] }];
    const guide = { nodes: [{ type: 'say' as const, lines: [{ face: 'aw1:nell', text: 'Hi.' }], next: 1 }, { type: 'end' as const }] };
    const m = { ...source(), map: { ...source().map, scriptedTurns, guide } };
    const c = missionContentOf(m)!;
    expect(c.map.scriptedTurns).toEqual(scriptedTurns);
    expect(c.map.guide).toBeUndefined();
    expect(checkMissionContent(JSON.parse(JSON.stringify(c)), c.id)).toEqual({ ok: true, value: c });
    // The fingerprint follows the turns: the leaderboard of a map whose script changed starts again.
    expect(await missionHash(c)).not.toBe(await missionHash(content()));
  });

  it('checks every field the device sends', () => {
    const c = content();
    expect(checkMissionContent(JSON.parse(JSON.stringify(c)), 'aw2:140')).toEqual({ ok: true, value: c });
    const refused = (v: unknown, id = 'aw2:140') => {
      const r = checkMissionContent(v, id);
      return r.ok ? 'ok' : r.reason;
    };
    expect(refused(c, 'aw2:141')).toBe('id');
    expect(refused({ ...c, id: 'aw2:140;x' }, 'aw2:140;x')).toBe('id');
    expect(refused({ ...c, game: 'aw1' })).toBe('game');
    expect(refused({ ...c, group: 'design' })).toBe('group');
    expect(refused({ ...c, rank: { par: 0 } })).toBe('rank');
    expect(refused({ ...c, rank: { par: 4, fullPower: 'yes' } })).toBe('rank');
    expect(refused({ ...c, reader: 0 })).toBe('reader');
    expect(refused({ ...c, map: 'x' })).toBe('map');
    expect(refused({ ...c, map: { ...c.map, width: 500 } })).toBe('map.size');
    expect(refused({ ...c, map: { ...c.map, rules: { base: 'awds' } } })).toBe('rules');
    expect(refused({ ...c, map: { ...c.map, rules: { base: 'aw2', custom: { general: { luck: 0 } } } } })).toBe('rules');
    expect(refused({ ...c, map: { ...c.map, players: [{ army: 'orangeStar', team: 1 }, { army: 'blueMoon', team: 1 }] } })).toBe('issue.oneTeam');
    expect(refused({ ...c, coChoice: [0, 0] })).toBe('slots');
    expect(refused({ ...c, coChoice: [2] })).toBe('slots');
    expect(refused({ ...c, humans: [-1] })).toBe('slots');
    expect(refused(null)).toBe('mission');
    expect(checkMissionContent({ ...c, rank: { par: 4, fullPower: true, extra: 1 } }, 'aw2:140')).toMatchObject({ ok: true, value: { rank: { par: 4, fullPower: true } } });
  });

  it('fingerprints what the mission plays, whatever the key order or the ROM text', async () => {
    const c = content();
    const reordered = JSON.parse(canonicalJson(c)) as MissionContent;
    expect(await missionHash(reordered)).toBe(await missionHash(c));
    const named = content({ ...duel(), name: 'Other language', dialogues: [] });
    expect(await missionHash(named)).toBe(await missionHash(c));
    expect(await missionHash({ ...c, reader: 20 })).toBe(await missionHash(c));
    const dumped = duel();
    dumped.units[0] = { ...dumped.units[0]!, x: 2 };
    expect(await missionHash(content(dumped))).not.toBe(await missionHash(c));
    expect(await missionHash({ ...c, group: 'campaign', rank: { par: 5 } })).not.toBe(await missionHash(c));
    expect(await missionHash(c)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('the leaderboard setup of a mission', () => {
  it('plays the mission’s armies and COs, every computer at the level, the player’s own CO where the game lets them pick', () => {
    const s = missionSetup(content(), 9, 'hard', AI_REVISION, ['aw2:andy', 'aw2:hawke']);
    expect(s).toMatchObject({ mapId: 'aw2:140', base: 'aw2', cos: ['aw2:andy', 'aw2:olaf'], ai: [false, true], aiLevel: ['hard', 'hard'], seed: 9, aiRevision: AI_REVISION });
    expect(s.passive).toBeUndefined();
  });

  it('tells the level a game set up on the device counts for, or that it does not count', () => {
    const c = content();
    const base = missionSetup(c, 1, 'extreme', AI_REVISION, ['aw2:sami']);
    expect(missionRunLevel(base, c)).toBe('extreme');
    expect(missionRunLevel({ ...base, aiLevel: ['normal', 'easy'] }, c)).toBe('easy');
    expect(missionRunLevel({ ...base, cos: ['aw2:sami', 'aw2:sturm'] }, c)).toBeNull();
    expect(missionRunLevel({ ...base, cos: ['awds:sami', 'aw2:olaf'] }, c)).toBeNull();
    expect(missionRunLevel({ ...base, cos: [null, 'aw2:olaf'] }, c)).toBeNull();
    expect(missionRunLevel({ ...base, ai: [false, false] }, c)).toBeNull();
    expect(missionRunLevel({ ...base, mapId: 'aw2:141' }, c)).toBeNull();
    expect(missionRunLevel({ ...base, tagCos: ['awds:sami', null] }, c)).toBeNull();
  });

  // The match rules of a versus map are written in the map itself (fog, funds…), which the comparison of
  // the setups does not read: the flag alone keeps such a game off the leaderboard.
  it('does not count a game whose match rules the player changed', () => {
    const versus = missionContentOf({ ...source(duel()), group: 'versus', rank: undefined, coChoice: [] })!;
    const std = missionSetup(versus, 1, 'normal', AI_REVISION, []);
    expect(missionRunLevel(std, versus)).toBe('normal');
    expect(missionRunLevel({ ...std, map: { ...std.map, fog: true, startingFunds: 9000 }, customRules: true }, versus)).toBeNull();
    expect(missionRunLevel({ ...missionSetup(content(), 1, 'normal', AI_REVISION, ['aw2:sami']), customRules: true }, content())).toBeNull();
  });

  // Owner's decision (08/12/2026): the Dual Strike campaign lets the player bring a second CO to many
  // missions and the ROM tables do not say which, so a partner never takes a game off the leaderboard.
  it('keeps a Dual Strike mission ranked when the player adds a tag partner', () => {
    const map: MapDef = { ...duel(), players: [{ army: 'orangeStar' }, { army: 'blueMoon', co: 'awds:olaf' }], rules: { base: 'awds' } };
    const c = missionContentOf({ ...source(map), id: 'awds:237', game: 'awds' })!;
    const alone = missionSetup(c, 1, 'normal', AI_REVISION, ['awds:jake']);
    const paired = missionSetup(c, 1, 'normal', AI_REVISION, ['awds:jake', null], ['awds:rachel', null]);
    expect(paired.tagCos).toEqual(['awds:rachel', null]);
    expect(missionRunLevel(alone, c)).toBe('normal');
    expect(missionRunLevel(paired, c)).toBe('normal');
    expect(missionRunLevel({ ...paired, tagCos: ['aw2:sami', null] }, c)).toBeNull();
    expect(missionRunLevel({ ...paired, tagCos: [null, 'awds:lash'] }, c)).toBeNull();
  });
});

describe('mission replays', () => {
  it('counts the units had, lost and the best turn of kills by replaying the game', () => {
    const map = river();
    const setup = { mapId: 'river', map, base: 'aw2' as const, cos: [null, null], ai: [true, true], seed: 7 };
    const start = tallyBattle(setup, []);
    const { state: s0 } = startGame(setup);
    expect(start.built).toEqual([0, 1].map((p) => s0.units.filter((u) => u.owner === p).length));
    const { actions, state } = playMission({ ...setup, aiLevel: ['easy', 'easy'] });
    const t = tallyBattle(setup, actions);
    expect(t.lost).toEqual(state.stats.unitsLost);
    for (const p of [0, 1]) expect(t.built[p]).toBe(start.built[p]! + state.stats.unitsBuilt[p]!);
    // Every unit lost by one side was destroyed by the other (no structures on this map).
    expect(t.bestTurnKills[0]! + t.bestTurnKills[1]!).toBeGreaterThan(0);
    expect(t.bestTurnKills[0]!).toBeLessThanOrEqual(t.lost[1]!);
  });

  it('replays a won mission game and scores it as the device does, never from what the device says', () => {
    const c = content();
    const { setup, actions, state } = won(c, 5, 'normal');
    expect(state.winnerTeam).toBe(state.players[0]!.team);
    const r = verifyMissionRun(c, 5, 'normal', AI_REVISION, { cos: ['aw2:andy'], actions });
    const player = scoringPlayer('aw2', state);
    const tally = tallyBattle(setup, actions);
    const score = missionScore({ game: 'aw2', group: 'campaign', rule: { par: 4 }, state, tally, player });
    expect(r).toEqual({ ok: true, value: { ...score, won: true, days: state.day, unitsLost: tally.lost[0] } });
    expect(verifyMissionRun(c, 5, 'normal', AI_REVISION, { cos: ['aw2:nobody'], actions })).toMatchObject({ ok: false, reason: 'co' });
    expect(verifyMissionRun(c, 5, 'normal', AI_REVISION, { cos: ['awds:andy'], actions })).toMatchObject({ ok: false, reason: 'co' });
    expect(verifyMissionRun(c, 5, 'godlike' as AiLevel, AI_REVISION, { cos: ['aw2:andy'], actions })).toMatchObject({ ok: false, reason: 'level' });
    const firstAi = actions.findIndex((_, i) => i > 0 && actions[i - 1]!.type === 'endTurn');
    const weak = [...actions.slice(0, firstAi), { type: 'endTurn' } as Action];
    expect(verifyMissionRun(c, 5, 'normal', AI_REVISION, { cos: ['aw2:andy'], actions: weak })).toMatchObject({ ok: false });
  });

  it('carries a long replay on from its checkpoint, through JSON as the device carries it back', () => {
    const map = river();
    map.players = map.players.map((p, i) => ({ ...p, co: i ? 'aw2:olaf' : undefined }));
    const c = content(map);
    const { actions } = won(c, 3, 'easy');
    const whole = verifyMissionRun(c, 3, 'easy', AI_REVISION, { cos: ['aw2:andy'], actions });
    expect(whole.ok).toBe(true);
    let from: MissionCheckpoint | undefined;
    let r: ReturnType<typeof verifyMissionRun>;
    let calls = 0;
    do {
      r = verifyMissionRun(c, 3, 'easy', AI_REVISION, { cos: ['aw2:andy'], actions }, { deadline: -1, ...(from ? { from } : {}) });
      if (!r.ok && 'checkpoint' in r) from = JSON.parse(JSON.stringify(r.checkpoint));
      calls++;
    } while (!r.ok && r.reason === 'timeout' && calls < 1000);
    expect(calls).toBeGreaterThan(2);
    expect(r).toEqual(whole);
  });

  it('resumes a mission replay whose checkpoint and actions came back from a jsonb column, keys reordered', () => {
    const map = river();
    map.players = map.players.map((p, i) => ({ ...p, co: i ? 'aw2:olaf' : undefined }));
    const c = content(map);
    const { actions } = won(c, 3, 'easy');
    const whole = verifyMissionRun(c, 3, 'easy', AI_REVISION, { cos: ['aw2:andy'], actions });
    const stopped = verifyMissionRun(c, 3, 'easy', AI_REVISION, { cos: ['aw2:andy'], actions }, { deadline: 0, now: () => 1 });
    if (stopped.ok || !('checkpoint' in stopped)) throw new Error('the replay did not stop');
    const from = asJsonb(stopped.checkpoint);
    expect(verifyMissionRun(c, 3, 'easy', AI_REVISION, { cos: ['aw2:andy'], actions: asJsonb(actions) }, { from })).toEqual(whole);
    expect(whole.ok).toBe(true);
  });

  it('has the computer play an enemy army the original hands to the player (AW1’s first Field Training)', () => {
    const map = duel();
    map.players = [{ army: 'orangeStar' }, { army: 'blueMoon', co: 'aw2:olaf', team: 2 }, { army: 'greenEarth', co: 'aw2:eagle', team: 3 }];
    map.units.push({ type: 'infantry', owner: 2, x: 5, y: 2 });
    const c = { ...content(map), humans: [2] };
    const { setup, actions } = won(c, 4, 'easy');
    expect(setup).toMatchObject({ ai: [false, true, true], aiLevel: ['easy', 'easy', 'easy'] });
    expect(setup.passive).toBeUndefined();
    expect(verifyMissionRun(c, 4, 'easy', AI_REVISION, { cos: ['aw2:andy'], actions }).ok).toBe(true);
  });
});

describe('the mission luck lock and the leaderboard', () => {
  const locked = () => content({ ...duel(), luckLock: { day: 1, player: 0 } });

  it('does not count a game with the lock switched off', () => {
    const c = locked();
    const setup = missionSetup(c, 5, 'normal', AI_REVISION, ['aw2:andy']);
    expect(setup).not.toHaveProperty('luckLockOff');
    expect(missionRunLevel(setup, c)).toBe('normal');
    expect(missionRunLevel({ ...setup, luckLockOff: true }, c)).toBeNull();
  });

  it('checks a bugs-fixed game with the lock: one played with it lifted is refused, not thrown', () => {
    // Two tanks a side: here the luck drawn or not changes what the computer plays (seed 2).
    const tanks = [0, 1].flatMap((x) => [{ type: 'tank' as const, owner: 0, x, y: 4 }, { type: 'tank' as const, owner: 1, x: 5 - x, y: 0 }]);
    const c = content({ ...duel(), units: tanks, luckLock: { day: 1, player: 0 } });
    const setup = missionSetup(c, 2, 'normal', AI_REVISION, ['aw2:andy'], undefined, true);
    const verify = (actions: Action[]) => verifyMissionRun(c, 2, 'normal', AI_REVISION, { cos: setup.cos, actions }, { fixBugs: true });
    expect(verify(playMission(setup).actions)).toMatchObject({ ok: true });
    // What a client before 0.3.6 recorded with the bugs fixed: luck drawn all along.
    const before = playMission({ ...setup, luckLockOff: true });
    expect(verify(before.actions)).toMatchObject({ ok: false, reason: 'aiMismatch' });
  });
});

describe('LocalService mission leaderboards', () => {
  const store = () => {
    let saved: LocalData | null = null;
    return { load: () => (saved ? structuredClone(saved) : null), save: (d: LocalData) => (saved = structuredClone(d)) };
  };

  it('ranks the variant with the original game\'s bugs fixed on a board of its own', async () => {
    const s = new LocalService(store(), { seed: () => 5 });
    await s.verifyCode('ann@example.com', '1');
    const c = content();
    const original = await s.startMissionRun('aw2:140', 'normal');
    const fixed = await s.startMissionRun('aw2:140', 'normal', true);
    expect(original.fixBugs).toBeUndefined();
    expect(fixed.fixBugs).toBe(true);
    const play = (variant?: true) => playMission(missionSetup(c, 5, 'normal', AI_REVISION, ['aw2:andy'], undefined, variant)).actions;
    const sent = (runId: string, variant?: true) => s.submitMissionRun({ runId, mission: c, cos: ['aw2:andy'], actions: play(variant), timeMs: 1 });
    expect(await sent(fixed.runId, true)).toMatchObject({ ok: true, position: 1 });
    expect(await s.missionLeaderboard('aw2:140', 'normal')).toEqual([]);
    expect(await s.missionLeaderboard('aw2:140', 'normal', { fixBugs: true })).toMatchObject([{ position: 1, player: { name: 'ann' } }]);
    expect(await sent(original.runId)).toMatchObject({ ok: true, position: 1 });
    expect(await s.missionLeaderboard('aw2:140', 'normal')).toHaveLength(1);
    expect(await s.missionLeaderboard('aw2:140', 'normal', { fixBugs: true })).toHaveLength(1);
  });

  it('hands out a seed, scores the game itself and ranks the mission as most players have it', async () => {
    const s = new LocalService(store(), { seed: () => 5, now: () => new Date(Date.UTC(2026, 10, 4)) });
    await expect(s.startMissionRun('aw2:140', 'normal')).rejects.toMatchObject({ code: 'signedOut' });
    await s.verifyCode('ann@example.com', '1');
    const c = content();
    const { actions } = won(c, 5, 'normal');
    const ticket = await s.startMissionRun('aw2:140', 'normal');
    expect(ticket).toMatchObject({ missionId: 'aw2:140', seed: 5, level: 'normal', aiRevision: AI_REVISION });
    await expect(s.submitMissionRun({ runId: ticket.runId, mission: { ...c, id: 'aw2:141' }, cos: ['aw2:andy'], actions, timeMs: 1 })).rejects.toMatchObject({ reason: 'mission.id' });
    const res = await s.submitMissionRun({ runId: ticket.runId, mission: c, cos: ['aw2:andy'], actions, timeMs: 90000 });
    expect(res).toMatchObject({ ok: true, position: 1, score: { won: true } });
    await expect(s.submitMissionRun({ runId: ticket.runId, mission: c, cos: ['aw2:andy'], actions, timeMs: 1 })).rejects.toMatchObject({ reason: 'submitted' });
    expect(await s.missionLeaderboard('aw2:140', 'normal')).toMatchObject([{ position: 1, player: { name: 'ann' }, timeMs: 90000 }]);
    expect(await s.missionLeaderboard('aw2:140', 'hard')).toEqual([]);

    // Two players with another dump: theirs becomes the mission most players have.
    const other = duel();
    other.units.push({ type: 'infantry', owner: 1, x: 5, y: 1 });
    const oc = content(other);
    const game = won(oc, 5, 'normal');
    for (const who of ['bob@example.com', 'cy@example.com']) {
      await s.verifyCode(who, '1');
      const t = await s.startMissionRun('aw2:140', 'normal');
      expect((await s.submitMissionRun({ runId: t.runId, mission: oc, cos: ['aw2:andy'], actions: game.actions, timeMs: 1000 })).ok).toBe(true);
    }
    expect((await s.missionLeaderboard('aw2:140', 'normal')).map((e) => e.player.name)).toEqual(['bob', 'cy']);
    // The top is cut; the signed-in player's own place stays.
    expect((await s.missionLeaderboard('aw2:140', 'normal', { limit: 1 })).map((e) => [e.position, e.player.name])).toEqual([[1, 'bob'], [2, 'cy']]);
    // Each content has its own leaderboard for who names it: Ann's game is first on her dump's.
    const board = async (mapHash: string) => (await s.missionLeaderboard('aw2:140', 'normal', { mapHash })).map((e) => e.player.name);
    expect(await board(await missionHash(c))).toEqual(['ann']);
    expect(await board(await missionHash(oc))).toEqual(['bob', 'cy']);
    expect(await board('0'.repeat(64))).toEqual([]);
  });
});

describe('versus maps', () => {
  const versus = (map: MapDef = { ...duel(), players: [{ army: 'orangeStar' }, { army: 'blueMoon', co: 'aw1:max' }] }) => missionContentOf({ ...source(map), id: 'aw2:1', group: 'versus', rank: undefined })!;
  const sent = (v: unknown) => checkMissionContent(JSON.parse(JSON.stringify(v)), 'aw2:1');

  it('writes the default COs into the map, leaves none to pick and has no rank', () => {
    const c = versus();
    // The map's own CO (of any game); else one per army, in the base game.
    expect(c.map.players.map((p) => p.co)).toEqual(['aw2:andy', 'aw1:max']);
    expect(c).toMatchObject({ group: 'versus', coChoice: [] });
    expect(c.rank).toBeUndefined();
    expect(sent(c)).toEqual({ ok: true, value: c });
    expect(sent({ ...c, rank: { par: 4 } })).toMatchObject({ ok: false, reason: 'rank' });
    expect(sent({ ...c, coChoice: [0] })).toMatchObject({ ok: false, reason: 'slots' });
    expect(sent({ ...content(), id: 'aw2:1', rank: undefined })).toMatchObject({ ok: false, reason: 'rank' });
  });

  it('counts only a game in the default settings, at Easy or Normal, in either variant', () => {
    const c = versus();
    const setup = missionSetup(c, 3, 'easy', AI_REVISION, [], undefined, true);
    expect(missionRunLevel(setup, c)).toBe('easy');
    expect(missionRunLevel({ ...setup, cos: ['aw2:sami', 'aw1:max'] }, c)).toBeNull();
    expect(missionRunLevel({ ...setup, cos: ['aw2:andy', 'aw2:olaf'] }, c)).toBeNull();
    expect(missionRunLevel({ ...setup, ai: [false, false] }, c)).toBeNull();
    expect(missionRunLevel({ ...setup, tagCos: ['awds:sami', null] }, c)).toBeNull();
  });

  it('has no board past Normal: a replay there costs the server more CPU than a call gets', () => {
    const c = versus();
    expect(boardLevels(c.group)).toEqual(['easy', 'normal']);
    expect(boardLevels(content().group)).toEqual(AI_LEVELS);
    for (const level of AI_LEVELS.slice(2)) {
      expect(missionRunLevel(missionSetup(c, 3, level, AI_REVISION, []), c), level).toBeNull();
      expect(verifyMissionRun(c, 3, level, AI_REVISION, { cos: [], actions: [] }), level).toEqual({ ok: false, reason: 'level' });
      expect(missionRunLevel(missionSetup(content(), 3, level, AI_REVISION, ['aw2:andy']), content()), level).toBe(level);
    }
  });

  it('replays a game with neither score nor rank, ranked by days, losses, then time', async () => {
    const c = versus();
    const s = new LocalService(undefined, { seed: () => 5 });
    await s.verifyCode('ann@example.com', '1');
    const ticket = await s.startMissionRun('aw2:1', 'normal');
    const game = won(c, ticket.seed, 'normal', []);
    const res = await s.submitMissionRun({ runId: ticket.runId, mission: c, cos: game.setup.cos, actions: game.actions, timeMs: 10 });
    expect(res).toEqual({ ok: true, position: 1, score: { won: true, days: game.state.day, unitsLost: game.state.stats.unitsLost[0] } });
    expect(await s.missionLeaderboard('aw2:1', 'normal')).toMatchObject([{ position: 1, score: null, rank: null, verified: true }]);
    const line = { score: null, days: 5, unitsLost: 1, timeMs: 10 };
    expect(compareMissionResults(line, { ...line, days: 6 })).toBeLessThan(0);
    expect(compareMissionResults(line, { ...line, unitsLost: 2 })).toBeLessThan(0);
    expect(compareMissionResults(line, { ...line, timeMs: 9 })).toBeGreaterThan(0);
  });
});

describe('the fingerprint of a ranked mission', () => {
  it('stays what it was before versus maps (the server’s leaderboards are kept by it)', async () => {
    expect(await missionHash(content())).toBe('b7e262e6f91adb69701622f7a97675fcada7626f769dbd439c0a61419d8ca40a');
  });
});
