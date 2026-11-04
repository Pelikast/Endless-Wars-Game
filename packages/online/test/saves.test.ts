import { describe, expect, it } from 'vitest';
import { checkCloudSave, LocalService, MAX_SAVE_CHARS, SupabaseService, type CloudSave } from '../src/index.js';

const game = (revision: number, seed = 1): CloudSave => ({ slot: 'game', revision, format: 1, data: { game: { seed } } });

describe('cloud saves', () => {
  it('checks every field of a slot', () => {
    expect(checkCloudSave(game(1))).toEqual({ ok: true, value: game(1) });
    expect(checkCloudSave({ ...game(1), slot: 'settings' })).toMatchObject({ ok: false, reason: 'slot' });
    expect(checkCloudSave({ ...game(1), slot: 'toString' })).toMatchObject({ ok: false, reason: 'slot' });
    for (const revision of [0, -1, 1.5, '2', 2 ** 53]) expect(checkCloudSave({ ...game(1), revision })).toMatchObject({ ok: false, reason: 'revision' });
    for (const format of [0, 101, null]) expect(checkCloudSave({ ...game(1), format })).toMatchObject({ ok: false, reason: 'format' });
    for (const data of [null, [], 'x']) expect(checkCloudSave({ ...game(1), data })).toMatchObject({ ok: false, reason: 'data' });
    expect(checkCloudSave({ ...game(1), data: { x: 'a'.repeat(MAX_SAVE_CHARS) } })).toMatchObject({ ok: false, reason: 'data' });
    expect(checkCloudSave({ ...game(1), updatedAt: 5 })).toMatchObject({ ok: false, reason: 'updatedAt' });
    expect(checkCloudSave(null)).toMatchObject({ ok: false, reason: 'save' });
  });

  it('keeps each player their own slots on the device, newer revisions only', async () => {
    const s = new LocalService(undefined, { now: () => new Date('2026-11-04T10:00:00Z') });
    await expect(s.listSaves()).rejects.toMatchObject({ code: 'signedOut' });
    await s.verifyCode('ann@example.com', '1');
    expect(await s.putSave(game(2))).toEqual({ ...game(2), updatedAt: '2026-11-04T10:00:00.000Z' });
    expect(await s.putSave(game(2, 9))).toBeNull();
    expect(await s.putSave(game(1, 9))).toBeNull();
    await expect(s.putSave({ ...game(3), slot: 'x' as never })).rejects.toMatchObject({ code: 'invalid', reason: 'slot' });
    expect((await s.listSaves()).map((x) => x.data)).toEqual([{ game: { seed: 1 } }]);
    await s.signOut();
    await s.verifyCode('bob@example.com', '1');
    expect(await s.listSaves()).toEqual([]);
  });

  it('upserts a slot through PostgREST and reads a stale write as null', async () => {
    const calls: { url: string; body: unknown; headers: Record<string, string> }[] = [];
    let stored: Record<string, unknown> | null = null;
    const http = (async (url: string, init: RequestInit) => {
      const body = init.body ? JSON.parse(init.body as string) : undefined;
      calls.push({ url, body, headers: init.headers as Record<string, string> });
      if (url.includes('/auth/v1/verify')) return Response.json({ access_token: 'a', refresh_token: 'r', expires_in: 3600, user: { id: 'u 1' } });
      if (url.includes('/rest/v1/profiles')) return Response.json([{ id: 'u 1', name: 'ann' }]);
      if (init.method === 'GET') return Response.json(stored ? [stored, { slot: 'records', revision: 1, format: 1, data: [] }] : []);
      const fresh = !stored || Number(stored.revision) < body.revision;
      if (fresh) stored = { ...body, updated_at: '2026-11-04T10:00:00Z' };
      return Response.json(fresh ? [stored] : []);
    }) as typeof fetch;
    const s = new SupabaseService({ url: 'https://p.supabase.co', anonKey: 'anon' }, undefined, http);
    await expect(s.putSave(game(1))).rejects.toMatchObject({ code: 'signedOut' });
    await s.verifyCode('ann@example.com', '12345678');
    expect(await s.putSave(game(4))).toEqual({ ...game(4), updatedAt: '2026-11-04T10:00:00Z' });
    const put = calls.at(-1)!;
    expect(put.url).toBe('https://p.supabase.co/rest/v1/saves?on_conflict=user_id,slot&select=slot,revision,format,data,updated_at');
    expect(put.body).toEqual({ user_id: 'u 1', slot: 'game', revision: 4, format: 1, data: { game: { seed: 1 } } });
    expect(put.headers.Prefer).toBe('resolution=merge-duplicates,return=representation');
    expect(await s.putSave(game(3))).toBeNull();
    // The damaged row (an array payload) is left out.
    expect(await s.listSaves()).toEqual([{ ...game(4), updatedAt: '2026-11-04T10:00:00Z' }]);
    expect(calls.at(-1)!.url).toContain('saves?user_id=eq.u%201&');
  });
});
