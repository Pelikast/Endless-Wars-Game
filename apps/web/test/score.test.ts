import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextAiAction } from '@awm/ai';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Session, type GameSetup } from '../src/game/session.js';
import { missionScore, powerScore, rankOf, scoringPlayer, speedScore, tallyBattle, techniqueScore, type BattleTally } from '../src/game/mission-score.js';
import { PAR_ADJUSTMENTS, rankRule } from '../src/game/rank-adjust.js';
import { t } from '../src/i18n/index.js';
import { parLines } from '../src/ui/rank.js';
import { beats, keepRecord, loadRecords, parseRecords, recordOf, type MissionRecord } from '../src/records.js';

const setup = (): GameSetup => ({ mapId: 'island', map: DEMO_MAPS.island!, base: 'aw2', cos: [null, null], ai: [true, true], seed: 7 });

describe('mission score (the games’ formulas)', () => {
  it('speed: 100 up to par, then down to 0 at four times par', () => {
    expect([8, 9, 10, 20, 31, 32, 50].map((d) => speedScore(d, 8))).toEqual([100, 96, 92, 50, 5, 0, 0]);
  });

  it('power: best turn × 1000 over the enemy units, at most 100', () => {
    expect(powerScore(1, 20)).toBe(50);
    expect(powerScore(3, 20)).toBe(100);
    expect(powerScore(2, 0)).toBe(0);
  });

  it('technique: bonus + 100 − losses in percent, 0 to 100', () => {
    expect(techniqueScore(10, 0, 20)).toBe(100);
    expect(techniqueScore(10, 3, 20)).toBe(90);
    expect(techniqueScore(10, 3, 10)).toBe(80);
    expect(techniqueScore(3, 4, 20)).toBe(0);
    expect(techniqueScore(0, 0, 20)).toBe(0);
  });

  it('ranks: AW2 and DS at 200 / 250 / 280, AW1 on its weighted total', () => {
    expect([0, 199, 200, 249, 250, 279, 280, 300].map((n) => rankOf('aw2', n, 'campaign'))).toEqual(['C', 'C', 'B', 'B', 'A', 'A', 'S', 'S']);
    expect([249, 250, 449, 450, 650, 850, 949, 950].map((n) => rankOf('aw1', n, 'campaign'))).toEqual(['E', 'D', 'D', 'C', 'B', 'A', 'A', 'S']);
    // AW1 0x0803978C: no S in game mode 0, Field Training.
    expect([949, 950, 999].map((n) => rankOf('aw1', n, 'training'))).toEqual(['A', 'A', 'A']);
    expect(rankOf('aw1', 950, 'warRoom')).toBe('S');
  });

  it('counts the units had, lost and the best turn of kills by replaying the game', () => {
    const s = new Session(setup());
    const start = tallyBattle(s.setup, []);
    expect(start.built).toEqual([0, 1].map((p) => s.state.units.filter((u) => u.owner === p).length));
    for (let i = 0; i < 400 && s.state.winnerTeam === null; i++) s.apply(nextAiAction(s.state, s.rules, 'easy'));
    const t = tallyBattle(s.setup, s.log);
    expect(t.lost).toEqual(s.state.stats.unitsLost);
    for (const p of [0, 1]) expect(t.built[p]).toBe(start.built[p]! + s.state.stats.unitsBuilt[p]!);
    // Every unit lost by one side was destroyed by the other (no structures on this map).
    expect(t.bestTurnKills[0]! + t.bestTurnKills[1]!).toBeGreaterThan(0);
    expect(t.bestTurnKills[0]!).toBeLessThanOrEqual(t.lost[1]!);
  });

  it('scores a victory per game, and zero on a defeat', () => {
    const s = new Session(setup()).state;
    s.day = 10;
    s.winnerTeam = s.players[0]!.team;
    const tally: BattleTally = { built: [10, 20], lost: [3, 20], bestTurnKills: [3, 4] };
    const base = { group: 'campaign' as const, rule: { par: 8 }, state: s, tally, player: 0 };
    expect(missionScore({ ...base, game: 'aw2' })).toEqual({ speed: 92, power: 100, technique: 90, total: 282, rank: 'S' });
    expect(missionScore({ ...base, game: 'aw2', group: 'warRoom' })).toMatchObject({ technique: 80, total: 272, rank: 'A' });
    expect(missionScore({ ...base, game: 'aw1' })).toEqual({ speed: 92, power: 100, technique: 90, total: 930, rank: 'A' });
    expect(missionScore({ ...base, game: 'aw1', rule: { par: 2, fullTechnique: true } })).toMatchObject({ speed: 0, technique: 100, total: 500, rank: 'C' });
    s.winnerTeam = s.players[1]!.team;
    expect(missionScore({ ...base, game: 'awds' })).toEqual({ speed: 0, power: 0, technique: 0, total: 0, rank: 'C' });
  });

  it("scores the player DS shows (Player_GetCurrentOrFirstInGame): whose turn it is, else the first in; AW2 the first in; AW1 the first army", () => {
    const s = new Session({ ...setup(), ai: [false, false] }).state;
    s.players.forEach((p) => (p.team = 1));
    s.winnerTeam = 1;
    s.current = 1;
    expect(scoringPlayer('awds', s)).toBe(1);
    expect(scoringPlayer('aw2', s)).toBe(0);
    // AW2 (sub_0807A908): a routed first army leaves the score to the next one in the game.
    s.players[0]!.defeated = true;
    expect(scoringPlayer('aw2', s)).toBe(1);
    expect(scoringPlayer('aw1', s)).toBe(0);
    s.players[0]!.defeated = false;
    s.players[1]!.defeated = true;
    expect(scoringPlayer('awds', s)).toBe(0);
    // A computer ally whose turn it is is not the person's score.
    s.players[1]!.defeated = false;
    s.players[1]!.ai = true;
    expect(scoringPlayer('awds', s)).toBe(0);
  });

  it('AW1 Troop Orders (training, par 3, 2 infantry each): 999 on day 3, 945 on day 4, A at best (no S in training)', () => {
    const s = new Session(setup()).state;
    s.winnerTeam = s.players[0]!.team;
    const tally: BattleTally = { built: [2, 2], lost: [0, 2], bestTurnKills: [1, 0] };
    const score = (day: number) => missionScore({ game: 'aw1', group: 'training', rule: { par: 3 }, state: { ...s, day }, tally, player: 0 });
    expect([3, 4, 5, 6].map((d) => [score(d).total, score(d).rank])).toEqual([
      [999, 'A'],
      [945, 'A'],
      [890, 'A'],
      [835, 'B'],
    ]);
  });
});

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

describe('pars relaxed by the rank bench (game/rank-adjust.ts)', () => {
  it('scores with a relaxed par only once the owner confirmed it', () => {
    const [id, adjusted] = Object.entries(PAR_ADJUSTMENTS)[0]!;
    expect(rankRule({ id, rank: { par: 1 } })).toEqual({ par: adjusted.confirmed ? adjusted.par : 1 });
    expect(rankRule({ id: 'awds:224', rank: { par: 7 } })).toEqual({ par: 7 });
    expect(rankRule({ id, rank: undefined })).toBeUndefined();
  });

  it('every relaxed par is a whole day count with its reason', () => {
    for (const [id, a] of Object.entries(PAR_ADJUSTMENTS)) {
      expect(id).toMatch(/^(awds|aw2|aw1):\d+(:hard)?$/);
      expect(Number.isInteger(a.par) && a.par > 0).toBe(true);
      expect(a.why.length).toBeGreaterThan(10);
    }
  });

  it('the mission card shows a confirmed relaxed par beside the game’s', () => {
    const [id, adjusted] = Object.entries(PAR_ADJUSTMENTS)[0]!;
    expect(parLines({ id, rank: { par: 1 } })).toEqual([adjusted.confirmed ? t('score.parAdjusted', { n: adjusted.par, game: 1 }) : t('score.par', { n: 1 })]);
    expect(parLines({ id: 'awds:224', rank: { par: 7 } })).toEqual([t('score.par', { n: 7 })]);
    expect(parLines({ id: 'awds:224' })).toEqual([]);
  });
});
