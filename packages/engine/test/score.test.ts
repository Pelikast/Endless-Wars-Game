import { describe, expect, it } from 'vitest';
import { createGame, GAME_RULES, missionScore, powerScore, rankOf, resolveRuleset, scoringPlayer, speedScore, techniqueScore, type MapDef, type ScoreInput } from '../src/index.js';

/** A 5x5 plain with an infantry each: a game state to score (the formulas read days, teams and the winner). */
function game() {
  const map: MapDef = {
    formatVersion: 1,
    name: 'Score',
    width: 5,
    height: 5,
    tiles: Array.from({ length: 25 }, () => ({ terrain: 'plain' as const })),
    units: [
      { type: 'infantry', owner: 0, x: 0, y: 0 },
      { type: 'infantry', owner: 1, x: 4, y: 4 },
    ],
    players: [{ army: 'orangeStar' }, { army: 'blueMoon' }],
    rules: { base: 'aw2' },
  };
  return createGame(map, resolveRuleset(map.rules, GAME_RULES), 7);
}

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

  it('scores a victory per game, and zero on a defeat', () => {
    const s = game();
    s.day = 10;
    s.winnerTeam = s.players[0]!.team;
    const tally: ScoreInput['tally'] = { built: [10, 20], lost: [3, 20], bestTurnKills: [3, 4] };
    const base = { group: 'campaign' as const, rule: { par: 8 }, state: s, tally, player: 0 };
    expect(missionScore({ ...base, game: 'aw2' })).toEqual({ speed: 92, power: 100, technique: 90, total: 282, rank: 'S' });
    expect(missionScore({ ...base, game: 'aw2', group: 'warRoom' })).toMatchObject({ technique: 80, total: 272, rank: 'A' });
    expect(missionScore({ ...base, game: 'aw1' })).toEqual({ speed: 92, power: 100, technique: 90, total: 930, rank: 'A' });
    expect(missionScore({ ...base, game: 'aw1', rule: { par: 2, fullTechnique: true } })).toMatchObject({ speed: 0, technique: 100, total: 500, rank: 'C' });
    s.winnerTeam = s.players[1]!.team;
    expect(missionScore({ ...base, game: 'awds' })).toEqual({ speed: 0, power: 0, technique: 0, total: 0, rank: 'C' });
  });

  it("scores the player DS shows (Player_GetCurrentOrFirstInGame): whose turn it is, else the first in; AW2 the first in; AW1 the first army", () => {
    const s = game();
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
    const s = game();
    s.winnerTeam = s.players[0]!.team;
    const tally: ScoreInput['tally'] = { built: [2, 2], lost: [0, 2], bestTurnKills: [1, 0] };
    const score = (day: number) => missionScore({ game: 'aw1', group: 'training', rule: { par: 3 }, state: { ...s, day }, tally, player: 0 });
    expect([3, 4, 5, 6].map((d) => [score(d).total, score(d).rank])).toEqual([
      [999, 'A'],
      [945, 'A'],
      [890, 'A'],
      [835, 'B'],
    ]);
  });
});
