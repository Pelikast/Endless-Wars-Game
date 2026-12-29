import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AI_REVISION, nextAiAction } from '@awm/ai';
import { bugFixesOf, GAMES, normaliseBugFixes, type Action, type BugFixes, type MapDef } from '@awm/engine';
import {
  LocalService,
  missionSetup,
  playAction,
  rankedSetup,
  rowBugFixes,
  startGame,
  SupabaseService,
  verifyMissionRun,
  verifyRun,
  type LocalData,
  type MissionContent,
} from '../src/index.js';

/** The original games' bugs fixed one by one, from the list asked for to the server's replay of it. */

const W = 10;
const H = 5;

/**
 * AW1 or AW2: the computer (army 2) has five soldiers, a base and thirty neutral cities around it, so that its
 * sixth soldier depends on the neutral properties counting (`neutralCap`) and on nothing else.
 */
function cities(base: 'aw1' | 'aw2' = 'aw2'): MapDef {
  const tiles: MapDef['tiles'] = Array.from({ length: W * H }, (_, i) => (i >= 20 ? { terrain: 'city', owner: null } : { terrain: 'plain' }));
  tiles[0] = { terrain: 'hq', owner: 0 };
  tiles[W - 1] = { terrain: 'hq', owner: 1 };
  tiles[W - 2] = { terrain: 'base', owner: 1 };
  return {
    formatVersion: 1,
    name: 'Cities',
    width: W,
    height: H,
    tiles,
    units: [{ type: 'infantry', owner: 0, x: 0, y: 1 }, ...Array.from({ length: 5 }, (_, i) => ({ type: 'infantry' as const, owner: 1, x: 3 + i, y: 1 }))],
    players: [{ army: 'orangeStar' }, { army: 'blueMoon', ai: true }],
    rules: { base },
    startingFunds: 10000,
  };
}

/** The person ends their turn and the computer plays its own, as the device records it. */
function turn(map: MapDef, fixBugs?: BugFixes): Action[] {
  let { rules, state } = startGame(rankedSetup('m', map, 5, 'normal', AI_REVISION, [null], undefined, fixBugs));
  const actions: Action[] = [];
  let action: Action = { type: 'endTurn' };
  for (let n = 0; n < 100; n++) {
    const r = playAction(state, rules, action);
    state = r.state;
    actions.push(r.action);
    if (state.current === 0) return actions;
    action = nextAiAction(state, rules, 'normal');
  }
  throw new Error('the computer never ended its turn');
}

/** `unfinished`: every action was the expected one; the game just goes on. */
const replay = (map: MapDef, actions: Action[], fixBugs: BugFixes | undefined, challenge = false) => {
  const r = verifyRun('m', map, 5, 'normal', AI_REVISION, { cos: [null], actions }, { fixBugs, challenge });
  return r.ok ? 'ok' : r.reason;
};

const content = (map: MapDef): MissionContent => ({ id: 'aw2:140', reader: 29, game: 'aw2', group: 'warRoom', coChoice: [0], rank: { par: 4, fullPower: true }, map });

function store() {
  let data: LocalData | null = null;
  return { load: () => data, save: (d: LocalData) => void (data = structuredClone(d)), data: () => data! };
}

describe('the server replays a run with exactly its fixes', () => {
  const map = cities();
  const original = turn(map);
  const counted = turn(map, ['neutralCap']);

  it('plays another game once the neutral properties count', () => {
    expect(counted).not.toEqual(original);
  });

  it('accepts only the computer of the fixes the run has', () => {
    expect(replay(map, original, undefined)).toBe('unfinished');
    expect(replay(map, counted, ['neutralCap'])).toBe('unfinished');
    expect(replay(map, counted, ['scoreWrap', 'phantomCargo', 'neutralCap'])).toBe('unfinished');
    expect(replay(map, counted, undefined)).toBe('aiMismatch');
    expect(replay(map, original, ['neutralCap'])).toBe('aiMismatch');
  });

  it('replays a run stored with `fixed_bugs` alone as before: without the sixth fix', () => {
    expect(rowBugFixes({ fixed_bugs: true, bug_fixes: null })).toBe(true);
    expect(rowBugFixes({ fixed_bugs: true })).toBe(true);
    expect(replay(map, original, true)).toBe('unfinished');
    expect(replay(map, counted, true)).toBe('aiMismatch');
  });

  it('takes the list of a row before `fixed_bugs`', () => {
    expect(rowBugFixes({ fixed_bugs: true, bug_fixes: ['neutralCap'] })).toEqual(['neutralCap']);
    expect(rowBugFixes({ fixed_bugs: false, bug_fixes: null })).toBeUndefined();
    expect(rowBugFixes({})).toBeUndefined();
  });

  it('refuses a fix of another game, or one it does not know', () => {
    expect(replay(map, original, ['soldierFire'])).toBe('bugFixes');
    expect(replay(map, original, ['nothing' as never])).toBe('bugFixes');
    expect(replay({ ...map, rules: { base: 'awds' } }, [], ['scoreWrap'])).toBe('bugFixes');
    const mission = (fixBugs: BugFixes) => verifyMissionRun(content(map), 5, 'normal', AI_REVISION, { cos: ['aw2:andy'], actions: [] }, { fixBugs });
    expect(mission(['joinGuard'])).toEqual({ ok: false, reason: 'bugFixes' });
    expect(mission(['neutralCap'])).toEqual({ ok: false, reason: 'unfinished' });
  });

  it('refuses any fix on a challenge of the day, and reads none as the original', () => {
    expect(replay(map, original, ['neutralCap'], true)).toBe('challengeVariant');
    expect(replay(map, original, [], true)).toBe('unfinished');
  });

  it('sets up a game with the list in order, each once, of its rules only, and none as no field', () => {
    const asked: BugFixes = ['neutralCap', 'scoreWrap', 'neutralCap', 'soldierFire'];
    for (const setup of [rankedSetup('m', map, 5, 'normal', AI_REVISION, [null], undefined, asked), missionSetup(content(map), 5, 'normal', AI_REVISION, [null], undefined, asked)]) {
      expect(setup.fixBugs).toEqual(['scoreWrap', 'neutralCap']);
      expect(startGame(setup).state.fixBugs).toEqual(['scoreWrap', 'neutralCap']);
    }
    expect(rankedSetup('m', map, 5, 'normal', AI_REVISION, [null], undefined, ['soldierFire'])).not.toHaveProperty('fixBugs');
    expect(startGame({ ...rankedSetup('m', map, 5, 'normal', AI_REVISION, [null]), fixBugs: [] }).state).not.toHaveProperty('fixBugs');
  });
});

describe('the local service keeps the list as the server does', () => {
  async function service() {
    const kept = store();
    const s = new LocalService(kept, { seed: () => 5 });
    await s.verifyCode('ann@example.com', '1');
    const pub = await s.publish(cities(), { description: '', tags: [] });
    return { s, kept, map: pub.id };
  }
  const run = (key: string, mapId: string, fixBugs?: BugFixes) => ({ key, mapId, version: 1, level: 'normal' as const, seed: 5, aiRevision: AI_REVISION, ...(fixBugs ? { fixBugs } : {}), playedAt: 't' });

  it('hands it back in order and each once, and none as absent', async () => {
    const { s, map } = await service();
    const list: BugFixes = ['neutralCap', 'scoreWrap', 'scoreWrap'];
    const kept = ['scoreWrap', 'neutralCap'];
    expect((await s.startRun(map, 'normal', list)).fixBugs).toEqual(kept);
    expect((await s.startDeviceRun(run('k1', map, list))).fixBugs).toEqual(kept);
    expect((await s.startMissionRun('aw2:140', 'normal', list)).fixBugs).toEqual(kept);
    expect((await s.startDeviceMissionRun({ key: 'k2', missionId: 'aw2:140', level: 'normal', seed: 5, aiRevision: AI_REVISION, fixBugs: list, playedAt: 't' })).fixBugs).toEqual(kept);
    expect(await s.startRun(map, 'normal', [])).not.toHaveProperty('fixBugs');
    expect((await s.startRun(map, 'normal', true)).fixBugs).toBe(true);
  });

  it('refuses an unknown fix at the start', async () => {
    const { s, map } = await service();
    const unknown = ['nothing' as never];
    for (const start of [() => s.startRun(map, 'normal', unknown), () => s.startDeviceRun(run('k', map, unknown)), () => s.startMissionRun('aw2:140', 'normal', unknown)]) {
      await expect(start()).rejects.toMatchObject({ code: 'invalid', reason: 'bugFixes' });
    }
  });

  it('replays each run with its own list, a run stored before the list with the first five', async () => {
    const { s, kept, map } = await service();
    const counted = turn(cities(), ['neutralCap']);
    const send = async (fixBugs: BugFixes) => {
      const { runId } = await s.startRun(map, 'normal', fixBugs);
      return s.submitRun({ runId, cos: [null], actions: counted, timeMs: 1 });
    };
    expect(await send(['neutralCap'])).toEqual({ ok: false, reason: 'unfinished' });
    expect(await send(true)).toEqual({ ok: false, reason: 'aiMismatch' });
    expect(await send(['soldierFire'])).toEqual({ ok: false, reason: 'bugFixes' });
    expect(Object.values(kept.data().runs).map((r) => r.fixBugs)).toEqual([['neutralCap'], true, ['soldierFire']]);
  });
});

describe('the server’s calls', () => {
  const saved = JSON.stringify({ access: 'a1', refresh: 'r1', expires: 9e15, profile: { id: 'u1', name: 'ann' } });
  const row = { run_id: 'r', map_id: 'm', mission_id: 'aw2:140', version: 2, seed: 7, level: 'hard', ai_revision: 1 };
  function server(answer: object) {
    const bodies: Record<string, unknown>[] = [];
    const http = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string) as Record<string, unknown>);
      return new Response(JSON.stringify([{ ...row, ...answer }]), { status: 200 });
    }) as typeof fetch;
    return { s: new SupabaseService({ url: 'https://p.supabase.co', anonKey: 'anon' }, { get: () => saved, set: () => {} }, http), bodies };
  }

  it('sends the list beside `p_fixed_bugs` and reads it back from the ticket', async () => {
    const { s, bodies } = server({ fixed_bugs: true, bug_fixes: ['scoreWrap', 'neutralCap'] });
    const list: BugFixes = ['neutralCap', 'scoreWrap'];
    const game = { key: 'k', level: 'hard' as const, seed: 7, aiRevision: 1, fixBugs: list, playedAt: 't' };
    expect((await s.startRun('m', 'hard', list)).fixBugs).toEqual(['scoreWrap', 'neutralCap']);
    expect((await s.startDeviceRun({ ...game, mapId: 'm', version: 2 })).fixBugs).toEqual(['scoreWrap', 'neutralCap']);
    expect((await s.startMissionRun('aw2:140', 'hard', list)).fixBugs).toEqual(['scoreWrap', 'neutralCap']);
    await s.startDeviceMissionRun({ ...game, missionId: 'aw2:140' });
    for (const body of bodies) expect(body).toMatchObject({ p_fixed_bugs: true, p_bug_fixes: ['scoreWrap', 'neutralCap'] });
  });

  it('sends no list for none, nor for the `true` of a game of an earlier version', async () => {
    const { s, bodies } = server({ fixed_bugs: true, bug_fixes: null });
    await s.startRun('m', 'hard', []);
    expect(bodies[0]).not.toHaveProperty('p_fixed_bugs');
    expect(bodies[0]).not.toHaveProperty('p_bug_fixes');
    expect((await s.startRun('m', 'hard', true)).fixBugs).toBe(true);
    expect(bodies[1]).toMatchObject({ p_fixed_bugs: true });
    expect(bodies[1]).not.toHaveProperty('p_bug_fixes');
    await s.startDeviceRun({ key: 'k', mapId: 'm', version: 2, level: 'hard', seed: 7, aiRevision: 1, fixBugs: [], playedAt: 't' });
    expect(bodies[2]).toMatchObject({ p_fixed_bugs: false });
    expect(bodies[2]).not.toHaveProperty('p_bug_fixes');
  });
});

describe('the server’s list of fixes', () => {
  it('is the engine’s, in its order (a new fix takes a new migration)', () => {
    const migrations = new URL('../../../supabase/migrations/', import.meta.url);
    const definitions = readdirSync(migrations)
      .sort()
      .flatMap((file) => /function public\.known_bug_fixes[\s\S]*?unnest\(array\[([^\]]*)\]/.exec(readFileSync(new URL(file, migrations), 'utf8'))?.[1] ?? []);
    const server = [...(definitions.at(-1) ?? '').matchAll(/'(\w+)'/g)].map((m) => m[1]);
    // Every fix belongs to some game: their union, put in the table's order, is the whole table.
    expect(server).toEqual(normaliseBugFixes(GAMES.flatMap((game) => bugFixesOf(game))));
  });
});
