import { describe, expect, it } from 'vitest';
import { checkProblemReport, LocalService, MAX_PROBLEM_CHARS, MAX_PROBLEM_TEXT, SupabaseService } from '../src/index.js';

const document = { kind: 'endless-wars-report', app: '0.9.1', errors: [], game: null };

describe('problem reports', () => {
  it('checks the text and bounds the document', () => {
    expect(checkProblemReport({ message: '  froze on day 3 ', document })).toEqual({ ok: true, value: { message: 'froze on day 3', document, appVersion: '0.9.1' } });
    expect(checkProblemReport({ message: '', document: {} })).toEqual({ ok: true, value: { message: '', document: {}, appVersion: null } });
    expect(checkProblemReport({ message: '', document: { app: 'v'.repeat(41) } })).toMatchObject({ ok: true, value: { appVersion: null } });
    expect(checkProblemReport({ message: '', document: { app: 3 } })).toMatchObject({ ok: true, value: { appVersion: null } });
    expect(checkProblemReport({ message: 'x'.repeat(MAX_PROBLEM_TEXT + 1), document })).toMatchObject({ ok: false, reason: 'problemText' });
    expect(checkProblemReport({ message: 5, document })).toMatchObject({ ok: false, reason: 'problemText' });
    for (const bad of [null, [], 'x', undefined]) expect(checkProblemReport({ message: '', document: bad })).toMatchObject({ ok: false, reason: 'problemDocument' });
    expect(checkProblemReport(null)).toMatchObject({ ok: false, reason: 'problemDocument' });
    expect(checkProblemReport({ message: '', document: { log: 'a'.repeat(MAX_PROBLEM_CHARS) } })).toMatchObject({ ok: false, reason: 'problemSize' });
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    expect(checkProblemReport({ message: '', document: cycle })).toMatchObject({ ok: false, reason: 'problemDocument' });
  });

  it('keeps nothing on the device: sending needs the server', async () => {
    const s = new LocalService();
    await expect(s.sendProblemReport('hi', document)).rejects.toMatchObject({ code: 'invalid', reason: 'noServer' });
  });

  it('sends through the edge function, signed in or not, and explains a refusal', async () => {
    const calls: { url: string; body: unknown; auth: string }[] = [];
    let answer: [number, unknown] = [200, { id: '42' }];
    const http = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(init.body as string), auth: (init.headers as Record<string, string>).Authorization ?? '' });
      return new Response(JSON.stringify(answer[1]), { status: answer[0] });
    }) as typeof fetch;
    const cfg = { url: 'https://p.supabase.co', anonKey: 'anon' };

    const anonymous = new SupabaseService(cfg, undefined, http);
    expect(await anonymous.sendProblemReport(' froze ', document)).toBe('42');
    expect(calls[0]).toEqual({ url: 'https://p.supabase.co/functions/v1/report-problem', body: { message: 'froze', document }, auth: 'Bearer anon' });

    let saved: string | null = JSON.stringify({ access: 'a1', refresh: 'r1', expires: 9e15, profile: { id: 'u1', name: 'ann' } });
    const signedIn = new SupabaseService(cfg, { get: () => saved, set: (v) => (saved = v) }, http);
    await signedIn.sendProblemReport('', document);
    expect(calls[1]!.auth).toBe('Bearer a1');

    // Refused on the device before any request.
    await expect(signedIn.sendProblemReport('', { log: 'a'.repeat(MAX_PROBLEM_CHARS) })).rejects.toMatchObject({ code: 'invalid', reason: 'problemSize' });
    expect(calls).toHaveLength(2);
    // The server's limits.
    answer = [429, { error: 'invalid', reason: 'tooMany' }];
    await expect(signedIn.sendProblemReport('', document)).rejects.toMatchObject({ code: 'invalid', reason: 'tooMany' });
    answer = [200, { ok: true }];
    await expect(signedIn.sendProblemReport('', document)).rejects.toMatchObject({ code: 'server' });
  });
});
