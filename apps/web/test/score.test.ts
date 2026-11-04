import { afterEach, describe, expect, it, vi } from 'vitest';
import { rankOf } from '@awm/engine';
import { t } from '../src/i18n/index.js';
import { parLines } from '../src/ui/rank.js';
import { beats, keepRecord, loadRecords, parseRecords, recordOf, type MissionRecord } from '../src/records.js';

describe('mission records', () => {
  afterEach(() => vi.unstubAllGlobals());
  const rec = (score: number, days: number, timeMs = 1000): MissionRecord =>
    recordOf({ speed: 100, power: 100, technique: 100, total: score, rank: rankOf('aw2', score, 'campaign') }, days, 1, timeMs, new Date(Date.UTC(2026, 9, 29)));

  it('a record beats another on score, then days, losses and time', () => {
    expect(beats(rec(260, 9), rec(250, 5))).toBe(true);
    expect(beats(rec(260, 9), rec(260, 8))).toBe(false);
    expect(beats(rec(260, 8, 500), rec(260, 8, 900))).toBe(true);
    expect(beats(rec(260, 8), rec(260, 8))).toBe(false);
  });

  it('keeps the best result per mission and reads damaged storage safely', () => {
    const items: Record<string, string> = {};
    vi.stubGlobal('localStorage', { getItem: (k: string) => items[k] ?? null, setItem: (k: string, v: string) => void (items[k] = v), removeItem: () => {} });
    expect(keepRecord('aw2:140', rec(250, 9))).toBe(true);
    expect(keepRecord('aw2:140', rec(240, 7))).toBe(false);
    expect(keepRecord('aw2:140', rec(290, 7))).toBe(true);
    expect(loadRecords()['aw2:140']).toMatchObject({ score: 290, rank: 'S', days: 7, at: '2026-10-29T00:00:00.000Z' });
    const good = rec(200, 3);
    const parsed = parseRecords({ ok: good, bad: { ...good, rank: 'Z' }, neg: { ...good, days: -1 }, text: 'x', __proto__: good });
    expect(Object.keys(parsed)).toEqual(['ok']);
    expect(parseRecords('[1]')).toEqual({});
    items['awm.records'] = '{';
    expect(loadRecords()).toEqual({});
  });
});

describe('the mission card’s par line', () => {
  it('shows the game’s own par, and nothing for an unranked mission', () => {
    expect(parLines({ rank: { par: 7 } })).toEqual([t('score.par', { n: 7 })]);
    expect(parLines({})).toEqual([]);
  });
});
