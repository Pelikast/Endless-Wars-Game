import { describe, expect, it } from 'vitest';
import type { MapDef } from '@awm/engine';
import { nextAiAction } from '@awm/ai';
import {
  applyViewDiff,
  createMatch,
  joinMatch,
  matchCommit,
  matchDeadline,
  matchRow,
  matchSummary,
  matchView,
  matchRules,
  playMatch,
  publicMap,
  recordOf,
  seatRows,
  stepsSince,
  type MatchCommit,
  type MatchRecord,
  type MatchStep,
  type MatchUpdate,
  type MatchView,
} from '../src/index.js';
import { DEMO_MAPS } from './match-games.js';

/** A battle as the database keeps it (rows.ts): rows and back, what each change writes, the listed summary. */

const NOW = Date.UTC(2026, 11, 16, 12);
const HOUR = 3_600_000;
const SETTINGS = { fog: true, funds: 1000, turnHours: 24 } as const;

function ok<T>(c: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!c.ok) throw new Error(c.reason);
  return c.value;
}

/** Ann's battle on River, open. */
const opened = (settings: typeof SETTINGS | { fog: boolean; funds: number; turnHours: null } = SETTINGS) =>
  ok(createMatch({ id: '00000000-0000-4000-8000-000000000001', seed: 5, inviteHash: 'f'.repeat(64) }, 'ann', { mapId: null, map: DEMO_MAPS.river! }, settings, null, null));

/** The record read back from the JSON of its rows, as the edge function gets it from `match_load`. */
function throughRows(r: MatchRecord): MatchRecord {
  const json = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  const c = matchCommit(null, { record: r, steps: [], reply: null }, NOW);
  return recordOf(json(matchRow(r, null)), r.inviteHash, json(seatRows(r)), json(c.private));
}

const aiOrder = (r: MatchRecord) => {
  const s = r.state!;
  return { op: 'act' as const, match: r.id, seq: r.seq, action: nextAiAction(matchView(s, matchRules(r), s.current, r.seq).state, matchRules(r), 'normal') };
};
const userOf = (r: MatchRecord) => r.seats[r.state!.current]!.user!;

describe('battle rows', () => {
  it('give the same battle back, open, started, played and ended', () => {
    let r = opened();
    expect(throughRows(r)).toEqual(r);
    r = ok(joinMatch(r, 'bob', 'aw2:max', null)).record;
    expect(throughRows(r)).toEqual(r);
    for (let n = 0; n < 30; n++) r = ok(playMatch(r, userOf(r), aiOrder(r))).record;
    expect(throughRows(r)).toEqual(r);
    r = ok(playMatch(r, 'bob', { op: 'resign', match: r.id })).record;
    expect(r.state!.winnerTeam).not.toBe(null);
    expect(throughRows(r)).toEqual(r);
    expect(seatRows(r).map((s) => s.result)).toEqual(['won', 'lost']);
    expect(matchRow(r, null)).toMatchObject({ status: 'ended', current_seat: null, winner_team: 0 });
  });

  it('write every seat\'s head view and its steps, replaced for the seat that played', () => {
    const open = opened();
    const created = matchCommit(null, { record: open, steps: [], reply: null }, NOW);
    expect(created.views).toEqual([]);
    expect(created.match).toMatchObject({ status: 'open', current_seat: null, deadline_at: null, armies: ['orangeStar', 'blueMoon'] });
    expect(created.seats.map((s) => s.user_id)).toEqual(['ann']);

    const join = ok(joinMatch(open, 'bob', null, null));
    const start = matchCommit({ record: open, deadline: null }, join, NOW);
    expect(start.views.map((v) => [v.seat, v.user_id, v.steps.length])).toEqual([[0, 'ann', 0], [1, 'bob', 0]]);
    expect(start.match.deadline_at).toBe(new Date(NOW + 24 * HOUR).toISOString());

    // What a seat reads after each change (`match_views`): its head view, and its kept steps, which
    // lead from the head it had when they start (`base`) to the new head.
    const kept = new Map<number, { base: MatchView; view: MatchView; steps: MatchStep[] }>(start.views.map((v) => [v.seat, { base: v.view, view: v.view, steps: [] }]));
    const apply = (c: MatchCommit) => {
      for (const v of c.views) {
        const k = kept.get(v.seat)!;
        kept.set(v.seat, v.reset ? { base: k.view, view: v.view, steps: v.steps } : { ...k, view: v.view, steps: [...k.steps, ...v.steps] });
      }
    };
    let r = join.record;
    let deadline = start.match.deadline_at;
    for (let n = 0; n < 40; n++) {
      const u: MatchUpdate = ok(playMatch(r, userOf(r), aiOrder(r)));
      const c = matchCommit({ record: r, deadline }, u, NOW + n * HOUR);
      expect(c.views.filter((v) => v.reset).map((v) => v.seat)).toEqual([u.reply!.seat]);
      expect(c.match.deadline_at === deadline).toBe(u.record.state!.current === r.state!.current && u.record.state!.day === r.state!.day);
      apply(c);
      r = u.record;
      deadline = c.match.deadline_at;
    }
    for (const [seat, k] of kept) {
      expect(k.view).toEqual(matchView(r.state!, matchRules(r), seat, r.seq, publicMap(r.setup.map)));
      expect(k.steps.length).toBeGreaterThan(0);
      expect(JSON.stringify(k.steps.reduce<MatchView | null>((v, s) => v && applyViewDiff(v, s.diff), k.base))).toBe(JSON.stringify(k.view));
    }

  });

  it('write no view for a resignation out of turn that leaves the battle running', () => {
    const tiles = Array.from({ length: 30 }, (_, i) => (i === 0 || i === 29 || i === 5 ? { terrain: 'hq' as const, owner: i === 0 ? 0 : i === 29 ? 1 : 2 } : { terrain: 'plain' as const }));
    const players = ['orangeStar', 'blueMoon', 'greenEarth'].map((army) => ({ army }));
    const map: MapDef = { formatVersion: 1, name: 'Three', width: 6, height: 5, tiles, units: [], players, rules: { base: 'aw2' as const } };
    let r = ok(createMatch({ id: '00000000-0000-4000-8000-000000000002', seed: 1, inviteHash: 'e'.repeat(64) }, 'ann', { mapId: null, map }, SETTINGS, null, null));
    for (const u of ['bob', 'cat']) r = ok(joinMatch(r, u, null, null)).record;
    const later = ok(playMatch(r, 'cat', { op: 'resign', match: r.id }));
    expect(later.steps).toEqual([]);
    const c = matchCommit({ record: r, deadline: null }, later, NOW);
    expect(c.views).toEqual([]);
    expect(c.seats[2]!.resigned).toBe(true);
  });

  it('give each change its turn clock', () => {
    const open = opened();
    const start = ok(joinMatch(open, 'bob', null, null)).record;
    expect(matchDeadline(open, open, NOW, null)).toBe(null);
    const due = new Date(NOW + 24 * HOUR).toISOString();
    expect(matchDeadline(open, start, NOW, null)).toBe(due);
    const turn = { ...start, state: { ...start.state!, current: 1 } };
    expect(matchDeadline(start, turn, NOW + HOUR, due)).toBe(new Date(NOW + 25 * HOUR).toISOString());
    expect(matchDeadline(start, { ...start, seq: 1 }, NOW + HOUR, due)).toBe(due);
    expect(matchDeadline(start, { ...turn, state: { ...turn.state, winnerTeam: 0 } }, NOW, due)).toBe(null);
    const free = opened({ fog: false, funds: 0, turnHours: null });
    expect(matchDeadline(free, ok(joinMatch(free, 'bob', null, null)).record, NOW, null)).toBe(null);
  });

  it('list a battle with its players\' names, a deleted one unnamed', () => {
    const r = ok(joinMatch(opened(), 'bob', 'aw2:max', null)).record;
    const names: Record<string, string> = { ann: 'Ann', bob: 'Bob' };
    const seats = seatRows(r).map((s) => ({ ...s, name: s.user_id ? names[s.user_id] ?? null : null }));
    const yours = matchSummary(matchRow(r, null), seats, 'ann');
    expect(yours.seats.map((s) => [s.army, s.name, s.co, s.you])).toEqual([['orangeStar', 'Ann', null, true], ['blueMoon', 'Bob', 'aw2:max', false]]);
    expect(yours).toMatchObject({ status: 'active', current: 0, yourTurn: true, day: 1, ended: null, mapName: DEMO_MAPS.river!.name });
    expect(matchSummary(matchRow(r, null), seats, 'bob').yourTurn).toBe(false);
    const gone = seats.map((s) => (s.seat === 1 ? { ...s, user_id: null } : s));
    expect(matchSummary(matchRow(r, null), gone, 'ann').seats[1]!.name).toBe(null);
    const open = opened();
    expect(matchSummary(matchRow(open, null), seatRows(open).map((s) => ({ ...s, name: 'Ann' })), 'ann').seats[1]).toEqual({ seat: 1, army: 'blueMoon', name: null, co: null, you: false });
  });

  it('give the kept steps after a seq only when they reach back to it', () => {
    const steps = [3, 4, 5].map((seq) => ({ seq }) as MatchStep);
    expect(stepsSince(steps, 2).map((s) => s.seq)).toEqual([3, 4, 5]);
    expect(stepsSince(steps, 4).map((s) => s.seq)).toEqual([5]);
    expect(stepsSince(steps, 1)).toEqual([]);
    expect(stepsSince(steps, undefined)).toEqual([]);
    expect(stepsSince([], 5)).toEqual([]);
  });
});
