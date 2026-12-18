import { describe, expect, it } from 'vitest';
import { OnlineError, SupabaseMatches, type MatchStep } from '../src/index.js';

/** `SupabaseMatches`: what it asks of the project and how it reads the answers (the server itself: supabase/tests and scripts/match-e2e.ts). */

const MATCH = '00000000-0000-4000-8000-000000000001';

function fake(answers: Record<string, unknown>) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const service = new SupabaseMatches(
    {
      user: () => ({ id: 'u-ann', name: 'Ann' }),
      request: async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
        calls.push({ method, path, ...(body !== undefined ? { body } : {}) });
        const key = Object.keys(answers).find((k) => path.startsWith(k));
        if (!key) throw new OnlineError('notFound');
        return answers[key] as T;
      },
    },
  );
  return { service, calls };
}

const row = (id: string, status: string, current: number | null, seats: { seat: number; user_id: string | null; co: string | null; profile: { name: string } | null }[]) => ({
  id,
  map_id: null,
  map_name: 'River',
  base: 'aw2',
  armies: ['orangeStar', 'blueMoon'],
  settings: { fog: true, funds: 1000, turnHours: 72 },
  status,
  current_seat: current,
  day: 3,
  seq: 40,
  winner_team: status === 'ended' ? 1 : null,
  deadline_at: null,
  match_seats: seats,
});

describe('SupabaseMatches', () => {
  it('lists the battles the project shows, the player\'s turn first, with names', async () => {
    const ann = { seat: 0, user_id: 'u-ann', co: 'aw2:andy', profile: { name: 'Ann' } };
    const { service, calls } = fake({
      '/rest/v1/matches': [
        row('m-ended', 'ended', null, [ann, { seat: 1, user_id: null, co: null, profile: null }]),
        row('m-wait', 'active', 1, [ann, { seat: 1, user_id: 'u-bob', co: null, profile: { name: 'Bob' } }]),
        row('m-turn', 'active', 0, [ann, { seat: 1, user_id: 'u-cat', co: null, profile: { name: 'Cat' } }]),
      ],
    });
    const list = await service.list();
    expect(list.map((m) => [m.id, m.yourTurn, m.status])).toEqual([['m-turn', true, 'active'], ['m-wait', false, 'active'], ['m-ended', false, 'ended']]);
    expect(list[2]!.seats.map((s) => s.name)).toEqual(['Ann', null]);
    expect(list[2]!.ended).toEqual({ winnerTeam: 1 });
    expect(calls[0]!.path).toMatch(/^\/rest\/v1\/matches\?select=id,.*match_seats\(seat,user_id,co,profile:profiles\(name\)\)/);
  });

  it('reads the player\'s own view and the steps after a seq', async () => {
    const steps = [41, 42].map((seq) => ({ seq }) as MatchStep);
    const { service, calls } = fake({ '/rest/v1/match_views': [{ view: { seq: 42 }, steps }] });
    expect((await service.view(MATCH, 41)).steps.map((s) => s.seq)).toEqual([42]);
    expect((await service.view(MATCH, 30)).steps).toEqual([]);
    expect(calls[0]!.path).toBe(`/rest/v1/match_views?match_id=eq.${MATCH}&select=view,steps`);
    await expect(fake({ '/rest/v1/match_views': [] }).service.view(MATCH)).rejects.toMatchObject({ code: 'notFound' });
  });

  it('sends every write to the match function, checked first', async () => {
    const { service, calls } = fake({ '/functions/v1/match': { match: { id: MATCH }, code: 'ABCD2345' } });
    const made = await service.create({ mapId: MATCH, settings: { fog: false, funds: 0, turnHours: null }, co: null });
    expect(made.code).toBe('ABCD2345');
    await service.act(MATCH, 3, { type: 'endTurn' });
    await service.resign(MATCH);
    expect(calls.map((c) => c.body)).toEqual([
      { op: 'create', mapId: MATCH, settings: { fog: false, funds: 0, turnHours: null }, co: null },
      { op: 'act', match: MATCH, seq: 3, action: { type: 'endTurn' } },
      { op: 'resign', match: MATCH },
    ]);
    await expect(service.act('not-a-battle', 3, { type: 'endTurn' })).rejects.toMatchObject({ code: 'invalid', reason: 'match' });
    await expect(service.join('short', null)).rejects.toMatchObject({ code: 'invalid', reason: 'code' });
    await expect(service.peek('ABCD')).rejects.toMatchObject({ code: 'invalid', reason: 'code' });
    expect(calls).toHaveLength(3);
  });

  it('sends a typed code as the server reads it, and a legacy token as it is', async () => {
    const { service, calls } = fake({ '/functions/v1/match': {} });
    await service.peek(' abcd-ef23 ');
    await service.join('abcd ef23', 'aw2:andy');
    await service.join('Ab-_Ab-_Ab-_Ab-_Ab-_Ab', null, 'aw2:max');
    expect(calls.map((c) => c.body)).toEqual([
      { op: 'peek', code: 'ABCDEF23' },
      { op: 'join', code: 'ABCDEF23', co: 'aw2:andy' },
      { op: 'join', code: 'Ab-_Ab-_Ab-_Ab-_Ab-_Ab', co: null, tagCo: 'aw2:max' },
    ]);
  });
});
