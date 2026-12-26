import { describe, expect, it } from 'vitest';
import type { Action, MapDef, TerrainId, UnitTypeId } from '@awm/engine';
import { checkMatchMap, checkMatchRequest, createMatch, joinMatch, matchRules, matchSetup, matchStatus, playMatch, teamsOf, timeoutMatch, viewFor, type MatchRecord, type MatchSettings, type MatchUpdate } from '../src/index.js';

/** Battles from creation to the end (docs/MATCHES.md § 4.2, § 4.5): checks, seats, orders, undo, resign, clock, retries. */

const MATCH = '00000000-0000-4000-8000-000000000001';
const SETTINGS: MatchSettings = { fog: false, funds: 1000, turnHours: 72 };

/** A plains map, an HQ per army in a corner, the given units. */
function plains(w: number, h: number, units: [UnitTypeId, number, number, number][], armies = 2, extra: Partial<MapDef> = {}): MapDef {
  const tiles: { terrain: TerrainId; owner?: number }[] = Array.from({ length: w * h }, () => ({ terrain: 'plain' }));
  const corners = [0, w * h - 1, w - 1, (h - 1) * w, Math.floor(h / 2) * w + Math.floor(w / 2)];
  for (let a = 0; a < armies; a++) tiles[corners[a]!] = { terrain: 'hq', owner: a };
  const players = ['orangeStar', 'blueMoon', 'greenEarth', 'yellowComet', 'blackHole'].slice(0, armies).map((army) => ({ army }));
  return { formatVersion: 1, name: 'Plains', width: w, height: h, tiles, units: units.map(([type, owner, x, y]) => ({ type, owner, x, y })), players, rules: { base: 'aw2' }, ...extra };
}

const duel = () => plains(6, 5, [['infantry', 0, 1, 2], ['tank', 0, 1, 3], ['infantry', 1, 4, 2]]);
const penta = () => plains(7, 7, [['infantry', 0, 1, 1], ['infantry', 1, 5, 5], ['infantry', 2, 5, 1], ['infantry', 3, 1, 5], ['infantry', 4, 3, 2]], 5);
const quad = () => plains(6, 6, [['infantry', 0, 1, 1], ['infantry', 1, 4, 4], ['infantry', 2, 4, 1], ['infantry', 3, 1, 4]], 4);

/** A started battle: `users[i]` in seat i; `teams` as the host chose them. */
function started(map: MapDef, settings = SETTINGS, users = ['ann', 'bob', 'cat', 'dan'].slice(0, map.players.length), teams?: number[]): MatchRecord {
  const made = createMatch({ id: MATCH, seed: 9, inviteHash: 'h' }, users[0]!, { mapId: null, map }, settings, null, null, teams);
  if (!made.ok) throw new Error(made.reason);
  let r = made.value;
  for (const u of users.slice(1)) r = ok(joinMatch(r, u, null, null)).record;
  return r;
}

function ok(c: { ok: true; value: MatchUpdate } | { ok: false; reason: string; detail?: string }): MatchUpdate {
  if (!c.ok) throw new Error(`${c.reason} ${c.detail ?? ''}`);
  return c.value;
}
function created(c: { ok: true; value: MatchRecord } | { ok: false; reason: string }): MatchRecord {
  if (!c.ok) throw new Error(c.reason);
  return c.value;
}
const reason = (c: { ok: boolean; reason?: string }) => (c.ok ? 'ok' : c.reason);
const act = (r: MatchRecord, user: string, action: Action, seq = r.seq) => playMatch(r, user, { op: 'act', match: r.id, seq, action });
const undo = (r: MatchRecord, user: string) => playMatch(r, user, { op: 'undo', match: r.id, seq: r.seq });
const END: Action = { type: 'endTurn' };

describe('battle requests (checkMatchRequest, checkMatchMap)', () => {
  const move: Action = { type: 'move', unit: 1, path: [[1, 1]], then: { type: 'wait' } };
  it('accepts well-formed requests', () => {
    expect(reason(checkMatchRequest({ op: 'create', map: duel(), settings: SETTINGS, co: 'aw2:andy' }))).toBe('ok');
    expect(reason(checkMatchRequest({ op: 'create', mapId: MATCH, settings: { ...SETTINGS, turnHours: null }, co: null, tagCo: null }))).toBe('ok');
    expect(reason(checkMatchRequest({ op: 'join', code: 'abcd-efgh', co: null }))).toBe('ok');
    // A client before 0.3.0 joins with `token`: the code read from its link, or an old link's token.
    expect(checkMatchRequest({ op: 'join', token: 'abcd-efgh', co: null })).toEqual({ ok: true, value: { op: 'join', code: 'ABCDEFGH', co: null } });
    expect(reason(checkMatchRequest({ op: 'peek', token: 'abcd-efgh' }))).toBe('code');
    expect(reason(checkMatchRequest({ op: 'join', code: 'A'.repeat(21) + '_', co: null }))).toBe('ok');
    expect(reason(checkMatchRequest({ op: 'peek', code: 'ABCDEFGH' }))).toBe('ok');
    expect(checkMatchRequest({ op: 'peek', code: ' abcd efgh ' })).toEqual({ ok: true, value: { op: 'peek', code: 'ABCDEFGH' } });
    expect(reason(checkMatchRequest({ op: 'act', match: MATCH, seq: 3, action: move }))).toBe('ok');
    for (const op of ['undo', 'resign', 'rematch']) expect(reason(checkMatchRequest({ op, match: MATCH, seq: 0 }))).toBe('ok');
  });

  it('refuses each malformed field with its reason', () => {
    const create = { op: 'create', map: duel(), settings: SETTINGS, co: null };
    expect(reason(checkMatchRequest(null))).toBe('request');
    expect(reason(checkMatchRequest({ op: 'delete' }))).toBe('op');
    expect(reason(checkMatchRequest({ ...create, mapId: MATCH }))).toBe('map');
    expect(reason(checkMatchRequest({ ...create, map: undefined }))).toBe('map');
    expect(reason(checkMatchRequest({ ...create, map: undefined, mapId: 'not-a-uuid' }))).toBe('map');
    for (const settings of [{ ...SETTINGS, fog: 'yes' }, { ...SETTINGS, funds: -1 }, { ...SETTINGS, funds: 1e7 }, { ...SETTINGS, turnHours: 48 }, null])
      expect(reason(checkMatchRequest({ ...create, settings }))).toBe('settings');
    expect(reason(checkMatchRequest({ ...create, co: 'x'.repeat(65) }))).toBe('co');
    expect(reason(checkMatchRequest({ ...create, tagCo: 5 }))).toBe('co');
    for (const code of ['short', 'ABCD-EFG0', 'ABCDEFGHJ', 5, undefined, null]) {
      expect(reason(checkMatchRequest({ op: 'join', code, co: null }))).toBe('code');
      expect(reason(checkMatchRequest({ op: 'peek', code }))).toBe('code');
    }
    expect(reason(checkMatchRequest({ op: 'join', code: 'ABCDEFGH', co: 5 }))).toBe('co');
    expect(reason(checkMatchRequest({ op: 'act', match: 'x', seq: 0, action: move }))).toBe('match');
    expect(reason(checkMatchRequest({ op: 'act', match: MATCH, seq: -1, action: move }))).toBe('seq');
    expect(reason(checkMatchRequest({ op: 'act', match: MATCH, seq: 0.5, action: move }))).toBe('seq');
    // The device's clock decides `timeUp` and `laser`; resigning has its own request.
    for (const type of ['timeUp', 'laser', 'resign', 'teleport']) expect(reason(checkMatchRequest({ op: 'act', match: MATCH, seq: 0, action: { type } }))).toBe('action');
    const long = { ...move, path: Array.from({ length: 1000 }, (_, i) => [i, i]) };
    expect(reason(checkMatchRequest({ op: 'act', match: MATCH, seq: 0, action: long }))).toBe('action');
  });

  it('reads the host\'s teams: one per army, 0 to 4, on two teams at least, counted against the map once it is known', () => {
    const create = { op: 'create', map: quad(), settings: SETTINGS, co: null };
    expect(checkMatchRequest({ ...create, teams: [0, 0, 1, 1] })).toMatchObject({ ok: true, value: { op: 'create', teams: [0, 0, 1, 1] } });
    expect(checkMatchRequest(create)).not.toHaveProperty('value.teams');
    // A published map is loaded later: only the shape is checked now.
    expect(reason(checkMatchRequest({ op: 'create', mapId: MATCH, settings: SETTINGS, co: null, teams: [2, 3] }))).toBe('ok');
    for (const teams of [[0, 1], [0, 0, 1, 1, 1], [0, 0, 0, 0], [0, 0, 1, 5], [0, 0, 1, -1], [0, 0, 1, 1.5], [0, 0, 1, '1'], 'ff', {}, null, []])
      expect(reason(checkMatchRequest({ ...create, teams }))).toBe('teams');
    for (const teams of [[0], [0, 0], [0, 1, 0, 1, 0, 1], [1, 1, 1]]) expect(reason(checkMatchRequest({ op: 'create', mapId: MATCH, settings: SETTINGS, co: null, teams }))).toBe('teams');
    // The map's own refusal comes first.
    expect(reason(checkMatchRequest({ ...create, map: { ...quad(), name: '' }, teams: [0, 0, 0, 0] }))).toBe('noName');
  });

  it('takes maps of two to five armies, Black Hole included, and teams for each of them', () => {
    expect(reason(checkMatchMap(penta()))).toBe('ok');
    expect(reason(checkMatchMap({ ...penta(), players: [...penta().players, { army: 'orangeStar' }] }))).toBe('file.players');
    const create = { op: 'create', map: penta(), settings: SETTINGS, co: null };
    expect(checkMatchRequest({ ...create, teams: [0, 0, 0, 0, 1] })).toMatchObject({ ok: true, value: { teams: [0, 0, 0, 0, 1] } });
    expect(checkMatchRequest({ ...create, teams: [0, 1, 2, 3, 4] })).toMatchObject({ ok: true });
    for (const teams of [[0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 1, 1], [0, 1, 2, 3, 5]]) expect(reason(checkMatchRequest({ ...create, teams }))).toBe('teams');
  });

  it('refuses maps a battle cannot be played on', () => {
    expect(reason(checkMatchMap(duel()))).toBe('ok');
    expect(reason(checkMatchMap({ ...duel(), name: '' }))).toBe('noName');
    expect(reason(checkMatchMap({ ...duel(), objectives: [{ type: 'timeLimit', player: 0, timed: 1, seconds: 600 }] }))).toBe('clock');
    expect(reason(checkMatchMap({ ...duel(), rules: { base: 'awds' }, satellite: { owner: 1, hp: 3, charge: 600 } }))).toBe('clock');
    // Every seat of a battle is a person: an army the map meant for the computer is let in (and made a person's), scripted turns are not.
    expect(reason(checkMatchMap({ ...duel(), players: [{ army: 'orangeStar' }, { army: 'blueMoon', ai: true }] }))).toBe('ok');
    expect(reason(checkMatchMap({ ...duel(), scriptedTurns: [{ player: 1, day: 1, orders: [] }] }))).toBe('scripted');
  });

  it('plays an army flagged for the computer as a person: the snapshot clears the flag, the rest stays', () => {
    const map = { ...duel(), players: [{ army: 'orangeStar' }, { army: 'blueMoon', ai: true, team: 1, funds: 500 }] };
    const record = started(map, SETTINGS, undefined, [0, 1]);
    expect(record.setup.map.players).toEqual([{ army: 'orangeStar', team: 0 }, { army: 'blueMoon', team: 1 }]);
    expect(record.state?.players.map((p) => p.ai)).toEqual([false, false]);
    expect(map.players[1]!.ai).toBe(true);
  });

  it('plays the map with the settings: fog and the same funds for every army', () => {
    const map = { ...duel(), players: [{ army: 'orangeStar', funds: 9000 }, { army: 'blueMoon' }] };
    const setup = matchSetup('m', map, { fog: true, funds: 3000, turnHours: 24 }, [{ co: 'aw2:andy', tagCo: null }, { co: null, tagCo: null }], 4);
    expect(setup.map.fog).toBe(true);
    expect(setup.map.startingFunds).toBe(3000);
    expect(setup.map.players.every((p) => !('funds' in p))).toBe(true);
    expect(setup.cos).toEqual(['aw2:andy', null]);
  });
});

describe('a battle of five armies', () => {
  it('seats five people, plays the turns in order and ends when the four on a team have beaten the fifth', () => {
    let r = started(penta(), SETTINGS, ['ann', 'bob', 'cat', 'dan', 'eve'], [0, 0, 0, 0, 1]);
    expect(matchStatus(r)).toBe('active');
    expect(r.setup.map.players.map((p) => p.army)).toEqual(['orangeStar', 'blueMoon', 'greenEarth', 'yellowComet', 'blackHole']);
    expect(teamsOf(r.setup.map)).toEqual([0, 0, 0, 0, 1]);
    for (const user of ['ann', 'bob', 'cat', 'dan']) r = ok(act(r, user, END)).record;
    expect(r.state?.current).toBe(4);
    expect(viewFor(r.state!, matchRules(r), 4).players.map((p) => p.team)).toEqual([0, 0, 0, 0, 1]);
    r = ok(act(r, 'eve', { type: 'resign' })).record;
    expect(matchStatus(r)).toBe('ended');
    expect(r.state?.winnerTeam).toBe(0);
  });
});

describe('battle seats (createMatch, joinMatch)', () => {
  it('fills the seats, starts with the last one and tells the others', () => {
    const map = plains(6, 6, [['infantry', 0, 1, 1], ['infantry', 1, 4, 4], ['infantry', 2, 4, 1]], 3);
    const made = createMatch({ id: MATCH, seed: 1, inviteHash: 'h' }, 'ann', { mapId: null, map }, SETTINGS, 'aw2:nobody', null);
    expect(reason(made)).toBe('co');
    let r = (createMatch({ id: MATCH, seed: 1, inviteHash: 'h' }, 'ann', { mapId: null, map }, SETTINGS, 'aw2:andy', null) as { value: MatchRecord }).value;
    expect(matchStatus(r)).toBe('open');
    expect(reason(joinMatch(r, 'ann', null, null))).toBe('joined');
    const second = ok(joinMatch(r, 'bob', 'aw2:max', null));
    expect(second.notify).toEqual([{ seat: 0, kind: 'joined' }]);
    expect(reason(playMatch(second.record, 'ann', { op: 'act', match: MATCH, seq: 0, action: END }))).toBe('notStarted');
    const third = ok(joinMatch(second.record, 'cat', null, null));
    r = third.record;
    expect(matchStatus(r)).toBe('active');
    expect(third.notify).toEqual([{ seat: 0, kind: 'joined' }, { seat: 1, kind: 'joined' }, { seat: 0, kind: 'turn' }]);
    expect(r.state!.players.map((p) => p.co?.id ?? null)).toEqual(['andy', 'max', null]);
    expect(reason(joinMatch(r, 'dan', null, null))).toBe('started');
  });
});

describe('battle teams (createMatch)', () => {
  const draw = { id: MATCH, seed: 1, inviteHash: 'h' };
  const make = (teams?: number[]) => createMatch(draw, 'ann', { mapId: null, map: quad() }, SETTINGS, null, null, teams);

  it('puts the host\'s teams on the map\'s snapshot (not on the map it came from), which the game and the view follow', () => {
    const map = quad();
    const made = created(createMatch(draw, 'ann', { mapId: null, map }, SETTINGS, null, null, [0, 1, 0, 1]));
    expect(made.setup.map.players.map((p) => p.team)).toEqual([0, 1, 0, 1]);
    expect(map.players.every((p) => p.team === undefined)).toBe(true);
    expect(teamsOf(made.setup.map)).toEqual([0, 1, 0, 1]);
    const r = started(quad(), SETTINGS, undefined, [0, 1, 0, 1]);
    expect(viewFor(r.state!, matchRules(r), 1).players.map((p) => p.team)).toEqual([0, 1, 0, 1]);
    expect(r.state!.players.map((p) => p.team)).toEqual([0, 1, 0, 1]);
  });

  it('keeps the map\'s own teams when there are none', () => {
    expect(created(make()).setup.map.players.map((p) => p.team)).toEqual([undefined, undefined, undefined, undefined]);
    expect(teamsOf(created(make()).setup.map)).toEqual([0, 1, 2, 3]);
    const own = { ...quad(), players: quad().players.map((p, i) => ({ ...p, team: i % 2 })) };
    expect(started(own).state!.players.map((p) => p.team)).toEqual([0, 1, 0, 1]);
  });

  it('refuses teams that do not fit the map or leave a single team', () => {
    expect(reason(make([0, 1]))).toBe('teams');
    expect(reason(make([0, 1, 0, 1, 0]))).toBe('teams');
    expect(reason(make([2, 2, 2, 2]))).toBe('teams');
    expect(reason(make([0, 0, 0, 1]))).toBe('ok');
  });

  it('ends the battle when one team is left: allies are not enemies', () => {
    let r = started(quad(), SETTINGS, undefined, [0, 1, 0, 1]);
    for (const [user, ended] of [['ann', false], ['bob', false], ['cat', true]] as const) {
      r = ok(playMatch(r, user, { op: 'resign', match: MATCH })).record;
      expect(r.state!.winnerTeam).toBe(ended ? 1 : null);
    }
    // Without teams, the same three resignations leave the last army alone against nobody: it wins as itself.
    let alone = started(quad());
    for (const user of ['ann', 'bob', 'cat']) alone = ok(playMatch(alone, user, { op: 'resign', match: MATCH })).record;
    expect(alone.state!.winnerTeam).toBe(3);
  });
});

describe('battle orders (playMatch)', () => {
  it('checks who may act, and when', () => {
    const r = started(duel());
    expect(reason(act(r, 'eve', END))).toBe('notParticipant');
    expect(reason(act(r, 'bob', END))).toBe('notYourTurn');
    expect(reason(act(r, 'ann', END, r.seq + 1))).toBe('stale');
    expect(reason(act(r, 'ann', { type: 'move', unit: 3, path: [[3, 2]], then: { type: 'wait' } }))).toBe('action');
    expect(reason(act(r, 'ann', { type: 'move', unit: 1 } as Action))).toBe('action');
  });

  it('plays an order, answers a retry with the same step and hands the turn over', () => {
    const r = started(duel());
    const move: Action = { type: 'move', unit: 1, path: [[2, 2]], then: { type: 'wait' } };
    const u = ok(act(r, 'ann', move));
    expect(u.record.seq).toBe(1);
    expect(u.record.log).toEqual([{ seat: 0, action: move }]);
    expect(u.steps.map((s) => [s.seat, s.seq])).toEqual([[0, 1], [1, 1]]);
    expect(u.reply).toBe(u.steps[0]);
    expect(u.notify).toEqual([]);
    const retry = ok(act(u.record, 'ann', move, 0));
    expect(retry.record).toBe(u.record);
    expect(retry.reply).toBe(u.reply);
    expect(retry.steps).toEqual([]);
    const ended = ok(act(u.record, 'ann', END));
    expect(ended.notify).toEqual([{ seat: 1, kind: 'turn' }]);
    expect(ended.record.state!.current).toBe(1);
    // The turn passed: a retry of the End turn still gets its answer, not "not your turn".
    expect(ok(act(ended.record, 'ann', END, 1)).reply).toBe(ended.reply);
  });

  it('knows a retry once the battle went through the database, whose jsonb reorders keys', () => {
    // Postgres keeps a jsonb object's keys shortest first, then by bytes: the order the server reads back.
    const jsonb = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(jsonb);
      if (!v || typeof v !== 'object') return v;
      const keys = Object.keys(v).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
      return Object.fromEntries(keys.map((k) => [k, jsonb((v as Record<string, unknown>)[k])]));
    };
    const move: Action = { type: 'move', unit: 1, path: [[2, 2]], then: { type: 'wait' } };
    const u = ok(act(started(duel()), 'ann', move));
    const stored = jsonb(u.record) as MatchRecord;
    expect(JSON.stringify(stored.last!.action)).not.toBe(JSON.stringify(move));
    const retry = ok(act(stored, 'ann', move, 0));
    expect(retry.record).toBe(stored);
    expect(retry.reply).toEqual(u.reply);
  });

  it('takes back a quiet order once, never luck, a sight or another turn', () => {
    const r = started(duel());
    const moved = ok(act(r, 'ann', { type: 'move', unit: 1, path: [[2, 2]], then: { type: 'wait' } })).record;
    const back = ok(undo(moved, 'ann'));
    expect(JSON.stringify(back.record.state)).toBe(JSON.stringify(r.state));
    expect(back.record.seq).toBe(2);
    expect(back.record.log).toEqual([]);
    expect(back.reply?.cause).toBe('undo');
    expect(reason(undo(back.record, 'ann'))).toBe('undo.once');
    const fought = ok(act(r, 'ann', { type: 'move', unit: 2, path: [[2, 3], [3, 3], [4, 3]], then: { type: 'attack', x: 4, y: 2 } })).record;
    expect(reason(undo(fought, 'ann'))).toBe('undo.luck');
    const handed = ok(act(r, 'ann', END)).record;
    expect(reason(undo(handed, 'bob'))).toBe('undo.none');
    const foggy = started(plains(9, 3, [['infantry', 0, 0, 1], ['infantry', 1, 5, 1]]), { ...SETTINGS, fog: true });
    const scouted = ok(act(foggy, 'ann', { type: 'move', unit: 1, path: [[1, 1], [2, 1], [3, 1]], then: { type: 'wait' } })).record;
    expect(reason(undo(scouted, 'ann'))).toBe('undo.revealed');
  });

  it('resigns on its turn, out of turn when that ends the battle, else when its turn comes', () => {
    const r = started(duel());
    const own = ok(playMatch(r, 'ann', { op: 'resign', match: MATCH }));
    expect(own.record.state!.winnerTeam).toBe(1);
    expect(own.notify).toEqual([{ seat: 1, kind: 'ended' }]);
    const other = ok(playMatch(r, 'bob', { op: 'resign', match: MATCH }));
    expect(other.record.state!.winnerTeam).toBe(0);
    expect(other.record.state!.current).toBe(0);
    expect(other.reply?.cause).toBe('resign');
    expect(reason(act(other.record, 'ann', END))).toBe('ended');

    let three = started(plains(6, 6, [['infantry', 0, 1, 1], ['infantry', 1, 4, 4], ['infantry', 2, 4, 1]], 3));
    const later = ok(playMatch(three, 'cat', { op: 'resign', match: MATCH }));
    expect(later.steps).toEqual([]);
    expect(later.record.seats[2]!.resigned).toBe(true);
    three = ok(act(later.record, 'ann', END)).record;
    const passed = ok(act(three, 'bob', END));
    expect(passed.steps.filter((s) => s.cause === 'resign').length).toBe(3);
    expect(passed.record.state!.players[2]!.defeated).toBe(true);
    expect(passed.record.state!.current).toBe(0);
    expect(passed.notify).toEqual([{ seat: 0, kind: 'turn' }]);
  });
});

describe('battle clock (timeoutMatch)', () => {
  it('ends an absent army turn, resigns it after two in a row, and forgets a turn played', () => {
    const r = started(duel());
    expect(reason(timeoutMatch(started(duel(), { ...SETTINGS, turnHours: null })))).toBe('noLimit');
    const first = ok(timeoutMatch(r));
    expect(first.record.state!.current).toBe(1);
    expect(first.record.seats[0]!.missed).toBe(1);
    expect(first.steps.every((s) => s.cause === 'timeout')).toBe(true);
    expect(first.notify).toEqual([{ seat: 1, kind: 'turn' }]);
    const back = ok(act(first.record, 'bob', END)).record;
    const played = ok(act(back, 'ann', { type: 'move', unit: 1, path: [[2, 2]], then: { type: 'wait' } })).record;
    expect(played.seats[0]!.missed).toBe(0);
    // Its next turn runs out too: two in a row.
    const out = ok(timeoutMatch(back));
    expect(out.record.state!.winnerTeam).toBe(1);
    expect(out.notify).toEqual([{ seat: 0, kind: 'ended' }, { seat: 1, kind: 'ended' }]);
    expect(reason(timeoutMatch(out.record))).toBe('ended');
  });
});

describe('a drop onto a unit hidden by fog', () => {
  // A Lander sails to the shoal in the middle of a strip of sea; Bob's Tank stands north of it, out of Ann's sight until then.
  const beach = (): MapDef => {
    const rows: TerrainId[][] = [
      ['hq', 'plain', 'plain', 'plain', 'plain'],
      ['sea', 'sea', 'shoal', 'sea', 'sea'],
      ['plain', 'plain', 'plain', 'plain', 'hq'],
    ];
    return {
      formatVersion: 1,
      name: 'Beach',
      width: 5,
      height: 3,
      tiles: rows.flat().map((terrain, i) => ({ terrain, ...(i === 0 ? { owner: 0 } : i === 14 ? { owner: 1 } : {}) })),
      units: [{ type: 'lander', owner: 0, x: 0, y: 1, cargo: [{ type: 'infantry' }, { type: 'mech' }] }, { type: 'tank', owner: 1, x: 2, y: 0 }],
      players: [{ army: 'orangeStar' }, { army: 'blueMoon' }],
      rules: { base: 'aw2' },
    };
  };

  it('plays the order: the unit stays aboard, the answer marks the trap, and it cannot be taken back', () => {
    const r = started(beach(), { ...SETTINGS, fog: true });
    const [lander] = r.state!.units;
    const [inf, mech] = lander!.cargo as [number, number];
    const order: Action = { type: 'move', unit: lander!.id, path: [[1, 1], [2, 1]], then: { type: 'unload', drops: [{ unit: inf, x: 2, y: 2 }, { unit: mech, x: 2, y: 0 }] } };
    const u = ok(act(r, 'ann', order));
    const after = u.record.state!.units.find((x) => x.id === lander!.id)!;
    expect(after).toMatchObject({ x: 2, y: 1, done: true, cargo: [mech] });
    expect(u.reply!.events).toContainEqual({ type: 'moved', unit: lander!.id, path: [[1, 1], [2, 1]], trapped: true });
    expect(reason(undo(u.record, 'ann'))).toBe('undo.revealed');
    // The Tank's owner is told of the drop made, never of the cargo still aboard.
    const theirs = u.steps.find((s) => s.seat === 1)!;
    expect(theirs.action).toMatchObject({ then: { type: 'unload', drops: [{ unit: inf, x: 2, y: 2 }] } });
    expect(JSON.stringify(theirs)).not.toContain(`"unit":${mech}`);
  });
});
