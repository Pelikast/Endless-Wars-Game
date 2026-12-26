import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AI_REVISION } from '@awm/ai';
import { LocalService, OnlineError, RULES_REVISION, type LocalData, type OnlineService } from '@awm/online';
import type { RomMission } from '@awm/rom';
import { keepAndSend, startRunQueue } from '../src/app/run-queue.js';
import { draftFor, gameSetup } from '../src/game/setup-draft.js';
import type { GameSetup } from '../src/game/session.js';
import { t } from '../src/i18n/index.js';
import { online } from '../src/online/client.js';
import { mapWaitingRun, startMapRun } from '../src/online/map-runs.js';
import { missionTicket, missionWaitingRun, rankedMissionSetup } from '../src/online/mission-runs.js';
import { sendOldRecords } from '../src/online/old-records.js';
import { placeRun, readWaitingRun, type MissionWaitingRun, type WaitingRun } from '../src/online/run-entry.js';
import { MAX_TRIES, RunSender, type RunNews } from '../src/online/run-sender.js';
import { runStore, type RunStore } from '../src/online/waiting-runs.js';
import type { MissionRecord } from '../src/records.js';
import { mission, playToWin, versus, winClaim } from './won-games.js';

/** The page's storage: each test starts empty, with no database and no kept entry. */
let items: Record<string, string>;
beforeEach(() => {
  items = {};
  globalThis.indexedDB = new IDBFactory();
  vi.stubGlobal('localStorage', { getItem: (k: string) => items[k] ?? null, setItem: (k: string, v: string) => void (items[k] = v), removeItem: (k: string) => void delete items[k] });
});
afterEach(() => vi.unstubAllGlobals());

/** A server of its own for each test. */
function server(): LocalService {
  let data: LocalData | null = null;
  return new LocalService({ load: () => data, save: (d) => (data = structuredClone(d)) });
}
const signIn = (s: OnlineService, name: string) => s.verifyCode(`${name}@example.com`, '1');

/** The service with some calls replaced (a cut network, a lost answer). */
function failing(s: LocalService, over: Partial<OnlineService>): OnlineService {
  return new Proxy(s, { get: (target, p) => over[p as keyof OnlineService] ?? (Reflect.get(target, p) as () => unknown).bind(target) });
}
/** A call that does its work and whose answer is lost the first time (a page reloaded, a network cut). */
function answerLost<A extends unknown[], R>(call: (...a: A) => Promise<R>): (...a: A) => Promise<R> {
  let lost = false;
  return async (...a) => {
    const r = await call(...a);
    if (lost) return r;
    lost = true;
    throw new OnlineError('network');
  };
}

function sender(service: OnlineService, store: RunStore, isOnline = () => true) {
  const news: RunNews[] = [];
  const s = new RunSender({ service: () => service, store, online: isOnline });
  return { news, flush: () => s.flush(), send: (key: string) => s.send(key, (n) => news.push(n)) };
}

const standard = (m: RomMission, level: 'easy' | 'normal' = 'normal') => {
  const draft = draftFor(m.id, m.map, { base: m.game, levels: [level, level] });
  return gameSetup(draft, 1);
};

/** A won game of `m` as it waits: with the server's ticket of `service` when signed in there, else the device's seed. */
async function won(m: RomMission, service: LocalService | null = null, level: 'easy' | 'normal' = 'normal'): Promise<MissionWaitingRun> {
  const device: GameSetup = { ...(await rankedMissionSetup(standard(m, level), m)), rulesRevision: RULES_REVISION };
  const ticket = service ? await service.startMissionRun(m.id, level) : null;
  const setup = ticket ? { ...device, seed: ticket.seed } : device;
  const { actions } = playToWin(setup);
  const run = missionWaitingRun(setup, actions, m, { timeMs: 60000, at: new Date(), claim: winClaim(setup, actions) }, null)!;
  const user = service?.user()?.id ?? null;
  return { ...run, user, ...(ticket ? { runId: ticket.runId, handed: true } : {}) };
}

const board = (s: OnlineService, id: string, level: 'easy' | 'normal' = 'normal') => s.missionLeaderboard(id, level);

describe('a game on its way to a leaderboard', () => {
  it('stays through a network cut at its end, then is sent once', async () => {
    const s = server();
    await signIn(s, 'ann');
    const run = await won(mission, s);
    let cut = true;
    const service = failing(s, { submitMissionRun: (sub) => (cut ? Promise.reject(new OnlineError('network')) : s.submitMissionRun(sub)) });
    const store = runStore();
    const queue = sender(service, store);
    await store.add(run);
    await queue.send(run.key);
    expect(queue.news).toEqual([{ kind: 'sending' }, { kind: 'kept', why: 'later' }]);
    expect(await store.all()).toHaveLength(1);
    cut = false;
    await queue.flush();
    await queue.flush();
    expect(await store.all()).toEqual([]);
    expect(await board(s, mission.id)).toMatchObject([{ position: 1, verified: true }]);
  });

  it('keeps both of two games finished before any could be sent', async () => {
    const s = server();
    await signIn(s, 'ann');
    const first = await won(mission, s);
    const second = await won(mission, s, 'easy');
    const store = runStore();
    await store.add(first);
    await store.add(second);
    const queue = sender(s, store);
    await queue.flush();
    expect(await board(s, mission.id)).toMatchObject([{ verified: true }]);
    expect(await board(s, mission.id, 'easy')).toMatchObject([{ verified: true }]);
  });

  it('goes before the older ones while its player looks at it', async () => {
    const s = server();
    await signIn(s, 'ann');
    const older = { ...(await won(mission, s)), playedAt: '2026-12-01T10:00:00.000Z' };
    const run = await won(mission, s, 'easy');
    const store = runStore();
    await store.add(older);
    await store.add(run);
    const order: (string | null)[] = [];
    const service = failing(s, { submitMissionRun: (sub) => (order.push(sub.runId), s.submitMissionRun(sub)) });
    await sender(service, store).send(run.key);
    expect(order).toEqual([run.runId, older.runId]);
  });

  it('is not sent twice by a page reloaded during the send', async () => {
    const s = server();
    await signIn(s, 'ann');
    const run = await won(mission);
    const store = runStore();
    await store.add(run);
    // The registration's answer is lost, then the submission's: each time a new page takes the queue up.
    const lost = failing(s, { startDeviceMissionRun: answerLost((g) => s.startDeviceMissionRun(g)), submitMissionRun: answerLost((sub) => s.submitMissionRun(sub)) });
    await sender(lost, store).flush();
    await sender(lost, runStore()).flush();
    expect(await runStore().all()).toHaveLength(1);
    const after = sender(lost, runStore());
    await after.flush();
    expect(await runStore().all()).toEqual([]);
    const lines = await board(s, mission.id);
    expect(lines).toHaveLength(1);
    // One run on the server, not one per try.
    await expect(s.submitMissionRun({ runId: 'q999', mission: run.mission, cos: run.cos, actions: [], timeMs: 0 })).rejects.toMatchObject({ code: 'notFound' });
  });

  it('is never given to another person who signs in', async () => {
    const s = server();
    await signIn(s, 'ann');
    const run = await won(mission, s);
    const store = runStore();
    await store.add(run);
    await s.signOut();
    await signIn(s, 'bo');
    await sender(s, store).flush();
    expect(await store.all()).toHaveLength(1);
    expect(await board(s, mission.id)).toEqual([]);
    await signIn(s, 'ann');
    await sender(s, store).flush();
    expect(await board(s, mission.id)).toMatchObject([{ player: { name: 'ann' } }]);
  });

  it('registers as a device game a ticket whose run is gone', async () => {
    const s = server();
    await signIn(s, 'ann');
    const run = { ...(await won(mission, s)), runId: 'q999' };
    const store = runStore();
    await store.add(run);
    await sender(s, store).flush();
    expect(await board(s, mission.id)).toMatchObject([{ verified: true }]);
  });

  it('stops at a server that is behind or full, and gives a failing game up after six tries', async () => {
    const s = server();
    await signIn(s, 'ann');
    const store = runStore();
    await store.add(await won(mission, s));
    await store.add(await won(mission, s, 'easy'));
    let calls = 0;
    const refusing = (error: OnlineError) => failing(s, { submitMissionRun: () => (calls++, Promise.reject(error)) });
    await sender(refusing(new OnlineError('invalid', 'serverOlder')), store).flush();
    await sender(refusing(new OnlineError('invalid', 'tooMany')), store).flush();
    expect(calls).toBe(2);
    expect((await store.all()).map((r) => r.tries)).toEqual([0, 0]);
    calls = 0;
    const broken = sender(refusing(new OnlineError('server', '500')), store);
    for (let i = 0; i < MAX_TRIES + 2; i++) await broken.flush();
    expect(calls).toBe(2 * MAX_TRIES);
    expect((await store.all()).map((r) => r.tries)).toEqual([MAX_TRIES, MAX_TRIES]);
  });

  it('drops a game the server refuses for good, and says why', async () => {
    const s = server();
    await signIn(s, 'ann');
    const run = await won(mission, s);
    const store = runStore();
    await store.add(run);
    const error = new OnlineError('invalid', 'submitted');
    const queue = sender(failing(s, { submitMissionRun: () => Promise.reject(error) }), store);
    await queue.send(run.key);
    expect(queue.news).toEqual([{ kind: 'sending' }, { kind: 'failed', error }]);
    expect(await store.all()).toEqual([]);
  });

  it('keeps a long replay that is not finished', async () => {
    const s = server();
    await signIn(s, 'ann');
    const run = await won(mission, s);
    const store = runStore();
    await store.add(run);
    const queue = sender(failing(s, { submitMissionRun: async () => ({ ok: false, reason: 'pending' }) }), store);
    await queue.send(run.key);
    expect(queue.news.at(-1)).toEqual({ kind: 'kept', why: 'pending' });
    expect(await store.all()).toMatchObject([{ tries: 1 }]);
  });
});

describe('a signed-out victory', () => {
  it('is kept, says so, and reaches the leaderboard verified at sign-in', async () => {
    vi.stubGlobal('window', { addEventListener: () => {} });
    startRunQueue();
    const setup: GameSetup = { ...(await rankedMissionSetup(standard(mission), mission)), rulesRevision: RULES_REVISION };
    expect(setup).toMatchObject({ aiRevision: AI_REVISION });
    expect(missionTicket(setup)).toBeNull();
    const { actions } = playToWin(setup);
    const run = missionWaitingRun(setup, actions, mission, { timeMs: 1000, at: new Date(), claim: winClaim(setup, actions) }, null)!;
    expect(run).toMatchObject({ user: null, runId: null, handed: false });
    const lines: string[] = [];
    await keepAndSend(run, (line) => lines.push(line));
    expect(lines).toEqual([t('online.keptSignedOut')]);
    await signIn(online(), 'cy');
    await vi.waitFor(async () => expect(await board(online(), mission.id)).toMatchObject([{ player: { name: 'cy' }, verified: true }]));
    await online().signOut();
  });

  it('on a won versus map is sent too, ranked without a score', async () => {
    const s = server();
    const run = await won(versus);
    expect(run.mission).toMatchObject({ group: 'versus', coChoice: [] });
    expect(run.claim.score).toBeUndefined();
    expect(run.cos).toEqual(['aw2:andy', 'aw2:olaf']);
    const store = runStore();
    await store.add(run);
    await signIn(s, 'ann');
    await sender(s, store).flush();
    expect(await board(s, versus.id)).toMatchObject([{ verified: true, score: null, rank: null }]);
  });

  it('on a challenge of the day takes the COs of its map and the original variant, whatever is asked', async () => {
    const [person, computer] = mission.map.players;
    const map = { ...mission.map, players: [{ ...person!, co: 'awds:andy', tagCo: 'awds:max' }, computer!], rules: { base: 'awds' as const } };
    const { setup, ranked } = await startMapRun({ id: 'm1', version: 1, map, dailyOn: '2027-01-10' }, 'normal', 'awds:sami', true);
    expect([setup.cos[0], setup.tagCos?.[0], setup.fixBugs, ranked.ticket.fixBugs]).toEqual(['awds:andy', 'awds:max', undefined, undefined]);
  });

  it('on a community map is played with the device’s ticket and sent at sign-in', async () => {
    // Nobody is signed in on the app's service: the map's seed is the device's.
    const map = { id: 'm1', version: 1, map: mission.map };
    const { setup, ranked } = await startMapRun(map, 'normal', null, undefined);
    expect(ranked).toMatchObject({ device: true, ticket: { runId: '', mapId: 'm1', version: 1, aiRevision: AI_REVISION } });
    const s = server();
    await signIn(s, 'maker');
    const published = await s.publish(mission.map, { description: '', tags: [] });
    await s.signOut();
    const { actions, state } = playToWin(setup);
    const run = mapWaitingRun(setup, actions, state, { ...ranked, ticket: { ...ranked.ticket, mapId: published.id } }, new Date())!;
    expect(run).toMatchObject({ kind: 'map', runId: null, user: null });
    const store = runStore();
    await store.add(run);
    await signIn(s, 'ann');
    await sender(s, store).flush();
    expect(await s.leaderboard(published.id, 'normal')).toMatchObject([{ player: { name: 'ann' }, verified: true }]);
    expect(await store.all()).toEqual([]);
    // A map changed since: the game is dropped.
    await s.signOut();
    await signIn(s, 'maker');
    await s.publish(mission.map, { description: '', tags: [] }, published.id);
    await store.add({ ...run, key: crypto.randomUUID() });
    await sender(s, store).flush();
    expect(await store.all()).toEqual([]);
  });
});

describe('the games the queue holds', () => {
  const entry = (patch: Partial<WaitingRun> & { days?: number } = {}): WaitingRun => {
    const { days = 8, ...rest } = patch;
    return {
      kind: 'map',
      mapId: 'm1',
      version: 1,
      key: 'k',
      user: null,
      runId: null,
      handed: false,
      level: 'normal',
      seed: 1,
      aiRevision: AI_REVISION,
      rules: RULES_REVISION,
      cos: [null, null],
      actions: [{ type: 'endTurn' }],
      timeMs: 1000,
      playedAt: '2026-12-24T10:00:00.000Z',
      claim: { days, unitsLost: 0 },
      tries: 0,
      ...rest,
    } as WaitingRun;
  };

  it('read back with their fixes, as a list or the `true` of earlier versions; anything else is a damaged entry', () => {
    const fixesOf = (fixBugs: unknown) => {
      const read = readWaitingRun({ ...entry(), fixBugs });
      return read ? read.fixBugs : 'damaged';
    };
    expect(fixesOf(true)).toBe(true);
    expect(fixesOf(['neutralCap', 'scoreWrap'])).toEqual(['scoreWrap', 'neutralCap']);
    for (const none of [undefined, false, []]) expect(fixesOf(none)).toBeUndefined();
    for (const bad of ['scoreWrap', 1, ['unknown'], {}]) expect(fixesOf(bad)).toBe('damaged');
  });

  it('are the best of each board among those without a run', () => {
    const kept = [entry({ key: 'a' })];
    expect(placeRun(kept, entry({ key: 'b', days: 7 }))).toEqual({ add: true, drop: ['a'] });
    expect(placeRun(kept, entry({ key: 'b', days: 9 }))).toEqual({ add: false, drop: [] });
    for (const other of [{ level: 'hard' as const }, { fixBugs: true as const }, { user: 'ann' }, { version: 2 }, { rules: RULES_REVISION - 1 }])
      expect(placeRun(kept, entry({ key: 'b', days: 9, ...other }))).toEqual({ add: true, drop: [] });
    // A run the server handed out waits for its game, whatever else there is.
    expect(placeRun(kept, entry({ key: 'b', days: 9, runId: 'r', handed: true }))).toEqual({ add: true, drop: [] });
  });

  it('are forty at most, the oldest dropped first', () => {
    const kept = Array.from({ length: 40 }, (_, i) => entry({ key: `k${i}`, mapId: `m${i}`, playedAt: `2026-12-24T10:00:${String(59 - i).padStart(2, '0')}.000Z` }));
    expect(placeRun(kept, entry({ key: 'new', mapId: 'new', playedAt: '2026-12-24T11:00:00.000Z' }))).toEqual({ add: true, drop: ['k39'] });
  });

  it('are read back field by field, a damaged one left out', async () => {
    const good = entry({ key: 'a' });
    expect(readWaitingRun(structuredClone(good))).toEqual(good);
    for (const damage of [{ key: '' }, { level: 'x' }, { claim: { days: 0, unitsLost: 0 } }, { actions: [null] }, { cos: 'x' }, { user: 3 }, { version: -1 }, { kind: 'x' }, { tries: -1 }])
      expect(readWaitingRun({ ...good, ...damage }), JSON.stringify(damage)).toBeNull();
    const run = await won(mission);
    await runStore().add(run);
    await runStore().add({ ...good, key: 'b', claim: { days: -1, unitsLost: 0 } });
    // Another store reads the database, as a page opened again.
    expect(await runStore().all()).toEqual([run]);
  });

  it('stay in memory when there is no database', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const store = runStore();
    await store.add(entry({ key: 'a' }));
    await store.update(entry({ key: 'a', tries: 2 }));
    expect(await store.all()).toMatchObject([{ key: 'a', tries: 2 }]);
    await store.remove('a');
    await store.update(entry({ key: 'a' }));
    expect(await store.all()).toEqual([]);
  });
});

describe('records from before games were sent', () => {
  const record: MissionRecord = { rank: 'S', score: 300, speed: 100, power: 100, technique: 100, days: 5, unitsLost: 0, timeMs: 1000, at: '2026-11-01T10:00:00.000Z' };
  const records = { [mission.id]: record, 'aw2:141': { ...record, level: 'normal' as const }, 'not a mission': record };

  it('are sent once, for the first player only', async () => {
    const s = server();
    const sent = vi.spyOn(s, 'sendOldRecords');
    await sendOldRecords(s, records);
    expect(sent).not.toHaveBeenCalled();
    await signIn(s, 'ann');
    sent.mockRejectedValueOnce(new OnlineError('network'));
    await sendOldRecords(s, records);
    await sendOldRecords(s, records);
    await sendOldRecords(s, records);
    expect(sent).toHaveBeenCalledTimes(2);
    expect(sent.mock.calls[1]![0]).toMatchObject([{ missionId: mission.id, score: 300 }]);
    expect(sent.mock.calls[1]![0]).toHaveLength(1);
    await s.signOut();
    await signIn(s, 'bo');
    await sendOldRecords(s, records);
    expect(sent).toHaveBeenCalledTimes(2);
    expect(await board(s, mission.id)).toMatchObject([{ player: { name: 'ann' }, verified: false }]);
  });
});
