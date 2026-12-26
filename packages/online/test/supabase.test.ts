import { describe, expect, it } from 'vitest';
import { OnlineError, SupabaseService, createOnlineService, LocalService } from '../src/index.js';
import { AI_REVISION } from '@awm/ai';

type Call = { method: string; url: string; body?: Record<string, unknown>; headers: Record<string, string> };

/** A fake project: answers by path, records each request. */
function fake(routes: Record<string, (c: Call) => [number, unknown]>) {
  const calls: Call[] = [];
  const http = (async (url: string, init: RequestInit) => {
    const c: Call = { method: init.method!, url, body: init.body ? JSON.parse(init.body as string) : undefined, headers: init.headers as Record<string, string> };
    calls.push(c);
    const path = url.replace('https://p.supabase.co', '');
    const key = Object.keys(routes).find((k) => path.startsWith(k));
    const [status, body] = key ? routes[key]!(c) : [404, { message: 'no route' }];
    return new Response(body === undefined ? '' : JSON.stringify(body), { status });
  }) as typeof fetch;
  return { http, calls };
}

const cfg = { url: 'https://p.supabase.co/', anonKey: 'anon' };
const session = { access_token: 'a1', refresh_token: 'r1', expires_in: 3600, user: { id: 'u1' } };

describe('SupabaseService', () => {
  it('signs in with an e-mail code, keeps the session and refreshes the token', async () => {
    let now = 1_000_000;
    let saved: string | null = null;
    const store = { get: () => saved, set: (v: string | null) => (saved = v) };
    const { http, calls } = fake({
      '/auth/v1/otp': () => [200, {}],
      '/auth/v1/verify': (c) => (c.body?.token === '123456' ? [200, session] : [403, { msg: 'Token has expired or is invalid' }]),
      '/rest/v1/profiles': () => [200, [{ id: 'u1', name: 'ann' }]],
      '/auth/v1/token': () => [200, { ...session, access_token: 'a2' }],
      '/rest/v1/rpc/start_run': () => [200, [{ run_id: 'r', map_id: 'm', version: 2, seed: 7, level: 'hard' }]],
    });
    const s = new SupabaseService(cfg, store, http, () => now);
    await expect(s.requestCode('nope')).rejects.toMatchObject({ code: 'invalid', reason: 'email' });
    await s.requestCode('ann@example.com');
    expect(calls[0]).toMatchObject({ url: 'https://p.supabase.co/auth/v1/otp', body: { email: 'ann@example.com', create_user: true } });
    await expect(s.verifyCode('ann@example.com', '000000')).rejects.toMatchObject({ code: 'badCode' });
    const seen: unknown[] = [];
    s.onUserChange((p) => seen.push(p));
    expect(await s.verifyCode('ann@example.com', '123456')).toEqual({ id: 'u1', name: 'ann' });
    expect(seen).toEqual([{ id: 'u1', name: 'ann' }]);
    expect(calls.at(-1)!.headers.Authorization).toBe('Bearer a1');

    const again = new SupabaseService(cfg, store, http, () => now);
    expect(again.user()).toEqual({ id: 'u1', name: 'ann' });
    now += 3600_000;
    expect(await again.startRun('m', 'hard')).toEqual({ runId: 'r', mapId: 'm', version: 2, seed: 7, level: 'hard' });
    expect(calls.at(-2)!.url).toContain('grant_type=refresh_token');
    expect(calls.at(-1)!.headers.Authorization).toBe('Bearer a2');

    // A long replay: the device calls again until the server has checked every action.
    let left = 2;
    const submit = fake({ '/functions/v1/submit-run': () => (left-- > 0 ? [200, { ok: false, reason: 'pending', done: 10 - 5 * left, total: 20 }] : [200, { ok: true, score: { won: true, days: 3 }, rank: 1 }]) });
    const ranked = new SupabaseService(cfg, store, submit.http, () => now);
    const progress: number[] = [];
    expect(await ranked.submitRun({ runId: 'r', cos: [null], actions: [], timeMs: 5 }, (d) => progress.push(d))).toMatchObject({ ok: true, rank: 1 });
    expect(submit.calls.map((c) => c.body)).toEqual([{ runId: 'r', cos: [null], actions: [], timeMs: 5 }, { runId: 'r', resume: true }, { runId: 'r', resume: true }]);
    expect(progress).toEqual([5, 10]);
  });

  it("starts, sends and lists mission leaderboard games, carrying a long replay's checkpoint back", async () => {
    let saved: string | null = JSON.stringify({ access: 'a1', refresh: 'r1', expires: 9e15, profile: { id: 'u1', name: 'ann' } });
    const store = { get: () => saved, set: (v: string | null) => (saved = v) };
    let left = 2;
    const { http, calls } = fake({
      '/rest/v1/rpc/start_mission_run': () => [200, [{ run_id: 'q', mission_id: 'aw2:140', seed: 7, level: 'hard', ai_revision: 1 }]],
      '/functions/v1/submit-mission-run': () =>
        left-- > 0 ? [200, { ok: false, reason: 'pending', done: 5, total: 20, checkpoint: `c${left}` }] : [200, { ok: true, score: { won: true, total: 280 }, position: 3 }],
      '/rest/v1/rpc/mission_leaderboard': () => [200, [{ place: 3, user_id: 'u1', name: 'ann', score: 280, grade: 'S', days: 8, units_lost: 1, time_ms: null, at: 'x', verified: true }]],
    });
    const s = new SupabaseService(cfg, store, http);
    expect(await s.startMissionRun('aw2:140', 'hard')).toEqual({ runId: 'q', missionId: 'aw2:140', seed: 7, level: 'hard', aiRevision: 1 });
    expect(calls[0]!.body).toMatchObject({ p_mission: 'aw2:140', p_level: 'hard' });
    const mission = { id: 'aw2:140' } as never;
    const sub = { runId: 'q', mission, cos: ['aw2:andy'], actions: [], timeMs: 5 };
    expect(await s.submitMissionRun(sub)).toEqual({ ok: true, score: { won: true, total: 280 }, position: 3 });
    expect(calls.slice(1, 4).map((c) => c.body)).toEqual([sub, { runId: 'q', resume: true, mission, checkpoint: 'c1' }, { runId: 'q', resume: true, mission, checkpoint: 'c0' }]);
    expect(await s.missionLeaderboard('aw2:140', 'hard')).toEqual([{ position: 3, player: { id: 'u1', name: 'ann' }, score: 280, rank: 'S', days: 8, unitsLost: 1, timeMs: 0, at: 'x', verified: true }]);
    // The content most players have unless the device names its own ROM's.
    expect(calls.at(-1)!.body).toEqual({ p_mission: 'aw2:140', p_level: 'hard', p_ai_revision: AI_REVISION, p_limit: 20, p_unverified: true });
    await s.missionLeaderboard('aw2:140', 'hard', { limit: 5, mapHash: 'ab'.repeat(32) });
    expect(calls.at(-1)!.body).toEqual({ p_mission: 'aw2:140', p_level: 'hard', p_ai_revision: AI_REVISION, p_limit: 5, p_unverified: true, p_map_hash: 'ab'.repeat(32) });
    // A replay still pending after every call: the checkpoint stays on the device's side of the service.
    left = 1000;
    expect(await s.submitMissionRun(sub)).toEqual({ ok: false, reason: 'pending', done: 5, total: 20 });
  });

  it('asks for the variant with the original game\'s bugs fixed only when it wants it, and reads it back from the ticket', async () => {
    let saved: string | null = JSON.stringify({ access: 'a1', refresh: 'r1', expires: 9e15, profile: { id: 'u1', name: 'ann' } });
    const store = { get: () => saved, set: (v: string | null) => (saved = v) };
    const { http, calls } = fake({
      '/rest/v1/rpc/start_run': (c) => [200, [{ run_id: 'r', map_id: 'm', version: 2, seed: 7, level: 'hard', ai_revision: 1, fixed_bugs: c.body?.p_fixed_bugs === true }]],
      '/rest/v1/rpc/start_mission_run': (c) => [200, [{ run_id: 'q', mission_id: 'aw2:140', seed: 7, level: 'hard', ai_revision: 1, fixed_bugs: c.body?.p_fixed_bugs === true }]],
      '/rest/v1/rpc/leaderboard': () => [200, []],
      '/rest/v1/rpc/mission_leaderboard': () => [200, []],
    });
    const s = new SupabaseService(cfg, store, http);
    // Without it: the calls an older server knows, and a ticket with no variant.
    expect(await s.startRun('m', 'hard')).toEqual({ runId: 'r', mapId: 'm', version: 2, seed: 7, level: 'hard', aiRevision: 1 });
    expect(calls.at(-1)!.body).toEqual({ p_map: 'm', p_level: 'hard', p_ai_revision: AI_REVISION });
    expect(await s.startRun('m', 'hard', true)).toMatchObject({ runId: 'r', fixBugs: true });
    expect(calls.at(-1)!.body).toEqual({ p_map: 'm', p_level: 'hard', p_ai_revision: AI_REVISION, p_fixed_bugs: true });
    expect(await s.startMissionRun('aw2:140', 'hard', true)).toMatchObject({ runId: 'q', fixBugs: true });
    expect(calls.at(-1)!.body).toEqual({ p_mission: 'aw2:140', p_level: 'hard', p_ai_revision: AI_REVISION, p_fixed_bugs: true });
    expect((await s.startMissionRun('aw2:140', 'hard')).fixBugs).toBeUndefined();
    await s.leaderboard('m', 'hard');
    expect(calls.at(-1)!.body).toEqual({ p_map: 'm', p_level: 'hard', p_limit: 50, p_unverified: true });
    await s.leaderboard('m', 'hard', 10, true);
    expect(calls.at(-1)!.body).toEqual({ p_map: 'm', p_level: 'hard', p_limit: 10, p_unverified: true, p_fixed_bugs: true });
    await s.missionLeaderboard('aw2:140', 'hard', { fixBugs: true });
    expect(calls.at(-1)!.body).toEqual({ p_mission: 'aw2:140', p_level: 'hard', p_ai_revision: AI_REVISION, p_limit: 20, p_unverified: true, p_fixed_bugs: true });
  });

  it('maps rows and errors', async () => {
    const row = { id: 'm1', name: 'Duel', tags: ['quick'], base: 'aw2', custom: false, width: 6, height: 5, players: 2, version: 1, created_at: 't', updated_at: 't', plays: 3, ratings: 2, avg_fun: 4.5, avg_balance: null, avg_looks: 3, avg_difficulty: null, owner: { id: 'u2', name: 'Bob' } };
    const { http, calls } = fake({
      '/rest/v1/rpc/search_maps': () => [200, [row]],
      '/rest/v1/rpc/leaderboard': () => [200, [{ rank: '1', user_id: 'u2', name: 'Bob', days: 4, units_lost: 1, time_ms: 9000, at: 't' }]],
      '/functions/v1/submit-run': () => [400, { error: 'invalid', reason: 'submitted' }],
    });
    const s = new SupabaseService(cfg, undefined, http);
    const [m] = await s.search({ text: 'duel', sort: 'new' });
    expect(m).toMatchObject({ id: 'm1', owner: { name: 'Bob' }, averages: { fun: 4.5, balance: null, looks: 3 } });
    expect(calls[0]!.body).toMatchObject({ p_text: 'duel', p_sort: 'new', p_limit: 20 });
    expect(calls[0]!.headers.Authorization).toBe('Bearer anon');
    expect(await s.leaderboard('m1', 'normal')).toEqual([{ rank: 1, player: { id: 'u2', name: 'Bob' }, days: 4, unitsLost: 1, timeMs: 9000, at: 't', verified: true }]);
    await expect(s.submitRun({ runId: 'r', cos: [], actions: [], timeMs: 0 })).rejects.toMatchObject({ code: 'signedOut' });
    await expect(s.publish({ formatVersion: 1 } as never, { description: '', tags: [] })).rejects.toBeInstanceOf(OnlineError);
  });

  it('refreshes the token once for concurrent calls, and keeps the session through a server failure', async () => {
    let now = 0;
    const stored = JSON.stringify({ access: 'a1', refresh: 'r1', expires: 1000, profile: { id: 'u1', name: 'ann' } });
    let saved: string | null = stored;
    const store = { get: () => saved, set: (v: string | null) => (saved = v) };
    let refresh: [number, unknown] = [500, { message: 'down' }];
    const { http, calls } = fake({
      '/auth/v1/token': () => refresh,
      '/rest/v1/ratings': () => [200, []],
      '/rest/v1/reports': () => [201, undefined],
    });
    const s = new SupabaseService(cfg, store, http, () => now);
    await expect(s.myRating('m1')).rejects.toMatchObject({ code: 'server' });
    expect(s.user()).toEqual({ id: 'u1', name: 'ann' });
    expect(saved).toBe(stored);

    refresh = [200, { ...session, access_token: 'a2', refresh_token: 'r2' }];
    await Promise.all([s.myRating('m1'), s.myRating('m2'), s.report('m3', 'spam')]);
    expect(calls.filter((c) => c.url.includes('/auth/v1/token'))).toHaveLength(2);
    expect(calls.slice(-3).map((c) => c.headers.Authorization)).toEqual(['Bearer a2', 'Bearer a2', 'Bearer a2']);
    const report = calls.at(-1)!;
    expect(report.url).toContain('/rest/v1/reports');
    expect(report.headers.Prefer).toBe('return=minimal');

    now = 10_000_000;
    refresh = [400, { error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' }];
    await expect(s.myRating('m1')).rejects.toMatchObject({ code: 'invalid' });
    expect(s.user()).toBeNull();
    expect(saved).toBeNull();
  });

  it('ignores a stored session of the wrong shape and encodes ids in queries', async () => {
    for (const bad of ['{oops', '5', 'null', JSON.stringify({ access: 'a', refresh: 'r', expires: 'soon', profile: { id: 'u', name: 'x' } })]) {
      expect(new SupabaseService(cfg, { get: () => bad, set: () => {} }).user()).toBeNull();
    }
    const { http, calls } = fake({ '/auth/v1/verify': () => [200, { ...session, user: { id: 'u 1&x' } }], '/rest/v1/': () => [200, []] });
    const s = new SupabaseService(cfg, undefined, http);
    await s.verifyCode('ann@example.com', '123456');
    await s.myRating('m&1');
    expect(calls[1]!.url).toContain('profiles?id=eq.u%201%26x&');
    expect(calls[2]!.url).toContain('ratings?map_id=eq.m%261&user_id=eq.u%201%26x&');
  });

  it('stays signed in when the profile cannot be read after the code was accepted', async () => {
    let saved: string | null = null;
    const { http, calls } = fake({ '/auth/v1/verify': () => [200, session], '/rest/v1/profiles': () => [500, { message: 'down' }] });
    const s = new SupabaseService(cfg, { get: () => saved, set: (v) => (saved = v) }, http);
    expect(await s.verifyCode(' ann@example.com ', '123456')).toEqual({ id: 'u1', name: 'ann' });
    expect(calls[1]!.headers.Authorization).toBe('Bearer a1');
    expect(JSON.parse(saved!)).toMatchObject({ access: 'a1', refresh: 'r1', profile: { id: 'u1', name: 'ann' } });
  });

  it('treats a second report of the same map as done', async () => {
    const { http } = fake({
      '/auth/v1/verify': () => [200, session],
      '/rest/v1/profiles': () => [200, []],
      '/rest/v1/reports': () => [409, { code: '23505', message: 'duplicate key value violates unique constraint "reports_map_id_user_id_key"' }],
    });
    const s = new SupabaseService(cfg, undefined, http);
    await s.verifyCode('ann@example.com', '123456');
    await expect(s.report('m1', 'spam')).resolves.toBeUndefined();
  });

  it("deletes the account through the edge function, then signs out; a map's missing author reads as null", async () => {
    let saved: string | null = JSON.stringify({ access: 'a1', refresh: 'r1', expires: 9e15, profile: { id: 'u1', name: 'ann' } });
    let answer: [number, unknown] = [500, { error: 'server' }];
    const row = { id: 'm1', name: 'Duel', base: 'aw2', width: 6, height: 5, players: 2, version: 1, created_at: 't', updated_at: 't', owner: null };
    const { http, calls } = fake({ '/functions/v1/delete-account': () => answer, '/rest/v1/rpc/search_maps': () => [200, [row]] });
    const s = new SupabaseService(cfg, { get: () => saved, set: (v) => (saved = v) }, http);
    await expect(s.deleteAccount()).rejects.toMatchObject({ code: 'server' });
    expect(s.user()).toEqual({ id: 'u1', name: 'ann' });
    answer = [200, { ok: true }];
    await s.deleteAccount();
    expect(calls.at(-1)).toMatchObject({ method: 'POST', body: { confirm: true } });
    expect(calls.at(-1)!.headers.Authorization).toBe('Bearer a1');
    expect(s.user()).toBeNull();
    expect(saved).toBeNull();
    // No logout call: the sign-in went with the account.
    expect(calls.every((c) => !c.url.includes('/auth/v1/logout'))).toBe(true);
    await expect(s.deleteAccount()).rejects.toMatchObject({ code: 'signedOut' });
    expect((await s.search({}))[0]!.owner).toBeNull();
  });

  it('registers device games, sends old records and reads the not verified lines', async () => {
    const saved = JSON.stringify({ access: 'a1', refresh: 'r1', expires: 9e15, profile: { id: 'u1', name: 'ann' } });
    const line = { user_id: 'u1', name: 'ann', days: 8, units_lost: 1, time_ms: 9, at: 'x', verified: false };
    const { http, calls } = fake({
      '/rest/v1/rpc/start_device_run': () => [200, [{ run_id: 'r', map_id: 'm', version: 2, seed: 7, level: 'hard', ai_revision: 1, fixed_bugs: false }]],
      '/rest/v1/rpc/start_device_mission_run': () => [200, [{ run_id: 'q', mission_id: 'aw2:140', seed: 8, level: 'easy', ai_revision: 1, fixed_bugs: true }]],
      '/rest/v1/rpc/submit_old_records': () => [200, 1000],
      '/rest/v1/rpc/leaderboard': () => [200, [{ rank: 1, ...line }]],
      '/rest/v1/rpc/mission_leaderboard': () => [200, [{ place: 1, score: null, grade: null, ...line }]],
    });
    const s = new SupabaseService(cfg, { get: () => saved, set: () => {} }, http);
    const run = { key: 'k', mapId: 'm', version: 2, level: 'hard' as const, seed: 7, aiRevision: 1, playedAt: 't' };
    expect(await s.startDeviceRun(run)).toEqual({ runId: 'r', mapId: 'm', version: 2, seed: 7, level: 'hard', aiRevision: 1 });
    expect(calls.at(-1)!.body).toEqual({ p_key: 'k', p_map: 'm', p_version: 2, p_level: 'hard', p_ai_revision: 1, p_seed: 7, p_fixed_bugs: false, p_played_at: 't' });
    const mission = { key: 'k2', missionId: 'aw2:140', level: 'easy' as const, seed: 8, aiRevision: 1, fixBugs: true as const, playedAt: 't' };
    expect(await s.startDeviceMissionRun(mission)).toEqual({ runId: 'q', missionId: 'aw2:140', seed: 8, level: 'easy', aiRevision: 1, fixBugs: true });
    expect(calls.at(-1)!.body).toEqual({ p_key: 'k2', p_mission: 'aw2:140', p_level: 'easy', p_ai_revision: 1, p_seed: 8, p_fixed_bugs: true, p_played_at: 't' });

    // As many calls as the server's limit per call asks for, none for nothing to send.
    const record = { missionId: 'aw2:140', score: 280, rank: 'S' as const, days: 8, unitsLost: 1, timeMs: 9, at: 't' };
    await s.sendOldRecords(Array.from({ length: 1001 }, () => record));
    const sent = calls.filter((c) => c.url.endsWith('submit_old_records')).map((c) => c.body!.p_records as unknown[]);
    expect(sent.map((r) => r.length)).toEqual([1000, 1]);
    expect(sent[1]![0]).toEqual({ mission_id: 'aw2:140', score: 280, grade: 'S', days: 8, units_lost: 1, time_ms: 9, at: 't' });
    const before = calls.length;
    await s.sendOldRecords([]);
    expect(calls).toHaveLength(before);

    expect(await s.leaderboard('m', 'hard')).toMatchObject([{ rank: 1, verified: false }]);
    expect(await s.missionLeaderboard('aw2:1', 'hard')).toMatchObject([{ position: 1, score: null, rank: null, verified: false }]);
  });

  it('says why a device game is not registered, and when the server has older rules', async () => {
    const saved = JSON.stringify({ access: 'a1', refresh: 'r1', expires: 9e15, profile: { id: 'u1', name: 'ann' } });
    let answer: [number, unknown] = [400, { code: 'PT400', message: 'version' }];
    const { http } = fake({ '/rest/v1/rpc/start_device_run': () => answer, '/functions/v1/submit-run': () => [400, { error: 'invalid', reason: 'serverOlder' }] });
    const s = new SupabaseService(cfg, { get: () => saved, set: () => {} }, http);
    const start = () => s.startDeviceRun({ key: 'k', mapId: 'm', version: 1, level: 'hard', seed: 7, aiRevision: 1, playedAt: 't' });
    await expect(start()).rejects.toMatchObject({ code: 'invalid', reason: 'version' });
    answer = [429, { code: 'PT429', message: 'tooMany' }];
    await expect(start()).rejects.toMatchObject({ code: 'invalid', reason: 'tooMany' });
    answer = [404, { code: 'PT404', message: 'notFound' }];
    await expect(start()).rejects.toMatchObject({ code: 'notFound' });
    await expect(s.submitRun({ runId: 'r', cos: [], actions: [], timeMs: 0 })).rejects.toMatchObject({ code: 'invalid', reason: 'serverOlder' });
  });

  it('falls back to the device when no project is configured', () => {
    expect(createOnlineService(undefined, () => new LocalService()).remote).toBe(false);
    expect(createOnlineService({ url: 'https://x', anonKey: 'k' }, () => new LocalService()).remote).toBe(true);
  });
});
