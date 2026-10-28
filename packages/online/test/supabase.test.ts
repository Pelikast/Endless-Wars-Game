import { describe, expect, it } from 'vitest';
import { OnlineError, SupabaseService, createOnlineService, LocalService } from '../src/index.js';

type Call = { method: string; url: string; body: any; headers: Record<string, string> };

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
      '/auth/v1/verify': (c) => (c.body.token === '123456' ? [200, session] : [403, { msg: 'Token has expired or is invalid' }]),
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
    expect(await s.leaderboard('m1', 'normal')).toEqual([{ rank: 1, player: { id: 'u2', name: 'Bob' }, days: 4, unitsLost: 1, timeMs: 9000, at: 't' }]);
    await expect(s.submitRun({ runId: 'r', cos: [], actions: [], timeMs: 0 })).rejects.toMatchObject({ code: 'signedOut' });
    await expect(s.publish({ formatVersion: 1 } as never, { description: '', tags: [] })).rejects.toBeInstanceOf(OnlineError);
  });

  it('falls back to the device when no project is configured', () => {
    expect(createOnlineService(undefined, () => new LocalService()).remote).toBe(false);
    expect(createOnlineService({ url: 'https://x', anonKey: 'k' }, () => new LocalService()).remote).toBe(true);
  });
});
