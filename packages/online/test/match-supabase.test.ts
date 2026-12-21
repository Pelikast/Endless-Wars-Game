import { describe, expect, it } from 'vitest';
import { deviceLogRow, deviceSeatRows, OnlineError, SupabaseMatches, type DeviceEntry, type MatchStep } from '../src/index.js';
import { submitDevicesTurn } from '../src/server.js';
import { FINGERPRINT, SETTINGS, ok, planOf, startedDevices, turn, userAt } from './devices-games.js';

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
        const answer = answers[key];
        return (typeof answer === 'function' ? answer(path) : answer) as T;
      },
    },
  );
  return { service, calls };
}

const row = (id: string, status: string, current: number | null, seats: { seat: number; user_id: string | null; co: string | null; computer?: boolean; joined_at?: string; profile: { name: string } | null }[]) => ({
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
    expect(calls[0]!.path).toMatch(/^\/rest\/v1\/matches\?select=id,.*match_seats\(seat,user_id,co,computer,joined_at,profile:profiles\(name\)\)/);
  });

  it('says which listed battle the player made: the one whose first seat taken is theirs', async () => {
    const mine = { seat: 1, user_id: 'u-ann', co: null, joined_at: '2026-12-19T10:00:00.5+00:00', profile: { name: 'Ann' } };
    const bobs = { seat: 0, user_id: 'u-bob', co: null, joined_at: '2026-12-19T09:00:00+00:00', profile: { name: 'Bob' } };
    const { service } = fake({
      '/rest/v1/matches': [
        // Ann made it (the creator takes any seat, here the second); Bob joined later.
        row('m-made', 'open', null, [mine, { seat: 0, user_id: 'u-bob', co: null, joined_at: '2026-12-19T10:05:00+00:00', profile: { name: 'Bob' } }]),
        row('m-joined', 'open', null, [mine, bobs]),
        // A server that sends no time says nothing of the creator.
        row('m-unknown', 'open', null, [{ ...mine, joined_at: undefined }]),
      ],
    });
    const list = await service.list();
    expect(list.map((m) => [m.id, m.youCreated])).toEqual([['m-made', true], ['m-joined', undefined], ['m-unknown', undefined]]);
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

  it('sends a cancellation and a leave as requests of their own, checked first', async () => {
    const { service, calls } = fake({ '/functions/v1/match': { ok: true } });
    await service.cancel(MATCH);
    await service.leave(MATCH);
    expect(calls.map((c) => c.body)).toEqual([{ op: 'cancel', match: MATCH }, { op: 'leave', match: MATCH }]);
    await expect(service.cancel('not-a-battle')).rejects.toMatchObject({ code: 'invalid', reason: 'match' });
    await expect(service.leave('not-a-battle')).rejects.toMatchObject({ code: 'invalid', reason: 'match' });
    expect(calls).toHaveLength(2);
  });

  it('sends the host\'s teams to the match function, and refuses bad ones before sending', async () => {
    const { service, calls } = fake({ '/functions/v1/match': { match: { id: MATCH }, code: 'ABCD2345' } });
    const settings = { fog: false, funds: 0, turnHours: null };
    await service.create({ mapId: MATCH, settings, co: null, teams: [0, 0, 1, 1] });
    expect(calls.map((c) => c.body)).toEqual([{ op: 'create', mapId: MATCH, settings, co: null, teams: [0, 0, 1, 1] }]);
    await expect(service.create({ mapId: MATCH, settings, co: null, teams: [0, 0, 1, 5] })).rejects.toMatchObject({ code: 'invalid', reason: 'teams' });
    expect(calls).toHaveLength(1);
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

  it('lists battles between devices with their kind and computer seats, server-refereed ones as before', async () => {
    const ann = { seat: 1, user_id: 'u-ann', co: null, profile: { name: 'Ann' } };
    const computer = { seat: 0, user_id: null, co: 'aw2:andy', computer: true, profile: null };
    const { service } = fake({
      '/rest/v1/matches': [
        { ...row('m-dev', 'active', 1, [computer, ann, { seat: 2, user_id: 'u-bob', co: null, computer: false, profile: { name: 'Bob' } }]), kind: 'devices', fingerprint: { game: 'aw2', mission: 'aw2:147:hard', reader: 1, hash: 'a'.repeat(64) }, armies: ['orangeStar', 'blueMoon', 'greenEarth'] },
        { ...row('m-ref', 'active', 1, [ann]), kind: 'referee', fingerprint: null },
      ],
    });
    const [dev, ref] = await service.list();
    expect(dev).toMatchObject({ id: 'm-dev', kind: 'devices', yourTurn: true, mission: 'aw2:147:hard' });
    expect(dev!.seats.map((x) => [x.name, x.computer ?? false, x.you])).toEqual([[null, true, false], ['Ann', false, true], ['Bob', false, false]]);
    expect(ref).not.toHaveProperty('kind');
    expect(ref).not.toHaveProperty('mission');
    expect(ref!.seats.every((x) => !('computer' in x))).toBe(true);
  });

  describe('a battle between devices', () => {
    const plan = planOf('C0', 'H1', 'H2');
    const started = startedDevices(plan);
    const sent = ok(submitDevicesTurn(started, userAt(1), { op: 'turn', match: started.id, seq: 0, turns: [turn(0), turn(1)], ended: null }));
    const after = ok(submitDevicesTurn(sent.record, userAt(2), { op: 'turn', match: started.id, seq: 1, turns: [turn(2), turn(0)], ended: null }));
    const entries: DeviceEntry[] = [sent.entry!, after.entry!];
    const r = after.record;
    const snapshot = [{ id: r.id, map_id: null, seq: r.seq, match_shared: { setup: r.setup, progress: r.progress }, match_seats: deviceSeatRows(r) }];

    it('reads the setup, the seats and the log from the project, ids encoded, and turns the rows back', async () => {
      const { service, calls } = fake({ '/rest/v1/matches?id=eq.': snapshot, '/rest/v1/match_turns': entries.map(deviceLogRow) });
      const log = await service.devicesLog('a b&c');
      expect(log).toEqual({ setup: r.setup, seats: r.seats, progress: r.progress, seq: 2, entries });
      expect(calls.map((c) => c.path)).toEqual([
        '/rest/v1/matches?id=eq.a%20b%26c&select=id,map_id,seq,match_shared(setup,progress),match_seats(seat,user_id,team,co,tag_co,missed,resigned,result,computer)',
        '/rest/v1/match_turns?match_id=eq.a%20b%26c&seq=gt.0&seq=lte.2&order=seq&limit=500&select=seq,seat,kind,body',
      ]);
      // The computer seat is no taken seat; the human ones hold their player.
      expect(log.seats.map((x) => x?.user ?? null)).toEqual([null, userAt(1), userAt(2)]);
    });

    it('asks only for the entries after a seq, up to the snapshot\'s, and none when it already has them all', async () => {
      const { service, calls } = fake({ '/rest/v1/matches?id=eq.': snapshot, '/rest/v1/match_turns': [deviceLogRow(entries[1]!)] });
      expect((await service.devicesLog(r.id, 1)).entries).toEqual([entries[1]]);
      expect(calls[1]!.path).toContain(`match_id=eq.${r.id}&seq=gt.1&seq=lte.2&order=seq`);
      const none = fake({ '/rest/v1/matches?id=eq.': snapshot });
      expect((await none.service.devicesLog(r.id, 2)).entries).toEqual([]);
      expect(none.calls).toHaveLength(1);
    });

    it('reads a long log page by page, and reads the shared row as a list of one too', async () => {
      const row = { seq: 1, seat: 1, kind: 'resign', body: {} };
      const long = [{ ...snapshot[0]!, seq: 600, match_shared: [snapshot[0]!.match_shared] }];
      const paths: string[] = [];
      const { service } = fake({
        '/rest/v1/matches?id=eq.': long,
        '/rest/v1/match_turns': (path: string) => {
          paths.push(path);
          const after = Number(/seq=gt\.(\d+)/.exec(path)?.[1]);
          return Array.from({ length: Math.min(500, 600 - after) }, (_, i) => ({ ...row, seq: after + i + 1 }));
        },
      });
      const log = await service.devicesLog(r.id);
      expect(log.entries).toHaveLength(600);
      expect(log.entries.map((e) => e.seq)).toEqual(Array.from({ length: 600 }, (_, i) => i + 1));
      expect(paths.map((x) => /seq=gt\.(\d+)/.exec(x)?.[1])).toEqual(['0', '500']);
    });

    it('refuses with notFound when nothing is readable: not a player, not a battle between devices', async () => {
      await expect(fake({ '/rest/v1/matches?id=eq.': [] }).service.devicesLog(r.id)).rejects.toMatchObject({ code: 'notFound' });
      await expect(fake({ '/rest/v1/matches?id=eq.': [{ ...snapshot[0], match_shared: null }] }).service.devicesLog(r.id)).rejects.toMatchObject({ code: 'notFound' });
    });

    it('sends the creation, the join with the fingerprint and the chunks to the match function, checked first', async () => {
      const reply = { seq: 1, progress: r.progress };
      const { service, calls } = fake({ '/functions/v1/match': reply });
      const request = { source: { rom: FINGERPRINT }, plan, seat: 1, settings: SETTINGS, base: 'aw2' as const, armies: ['orangeStar', 'blueMoon', 'greenEarth'], co: null };
      await service.createDevices(request);
      await service.join('abcd-ef23', 'aw2:andy', undefined, FINGERPRINT);
      await service.join('abcdef23', null, null);
      expect(await service.sendTurn(r.id, 0, [turn(0), turn(1)], null)).toEqual(reply);
      expect(calls.map((c) => c.body)).toEqual([
        { op: 'createDevices', ...request },
        { op: 'join', code: 'ABCDEF23', co: 'aw2:andy', fingerprint: FINGERPRINT },
        { op: 'join', code: 'ABCDEF23', co: null, tagCo: null },
        { op: 'turn', match: r.id, seq: 0, turns: [turn(0), turn(1)], ended: null },
      ]);
      await expect(service.sendTurn('nope', 0, [turn(0)], null)).rejects.toMatchObject({ code: 'invalid', reason: 'match' });
      await expect(service.createDevices({ ...request, seat: 0 })).rejects.toMatchObject({ code: 'invalid', reason: 'seat' });
      await expect(service.join('abcdef23', null, undefined, { ...FINGERPRINT, hash: 'x' })).rejects.toMatchObject({ code: 'invalid', reason: 'fingerprint' });
      expect(calls).toHaveLength(4);
    });
  });
});
