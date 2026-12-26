import { describe, expect, it } from 'vitest';
import { generateChallenge, judgeNormal, playTrial, TRIAL_SETTINGS, type TrialGame } from '../src/index.js';

const games = (text: string): TrialGame[] => text.split(' ').map((g) => ({ result: g[0] === 'W' ? 'won' : g[0] === 'L' ? 'lost' : 'undecided', day: Number(g.slice(1)), actions: 100 }));

describe('trials', () => {
  it('judges balance, stalemates and pace from the Normal games', () => {
    const judge = (text: string) => judgeNormal(games(text), TRIAL_SETTINGS);
    expect(judge('W12 W15 L18 L20 W17 U41')).toBeNull();
    expect(judge('L12 L15 L18 L20 W17 L22')).toBe('tooHard');
    expect(judge('W12 W15 W18 W20 W17 W22')).toBe('tooEasy');
    expect(judge('W12 U41 L18 U41 W17 L22')).toBe('stalemate');
    expect(judge('W4 L5 W4 L5 W3 L5')).toBe('tooShort');
    expect(judge('W35 L38 W39 L36 W35 L38')).toBe('tooLong');
  });

  it('plays a challenge to its end, the same way each time, and times the decisions', () => {
    const { map } = generateChallenge(5, { family: 'battle', base: 'aw2', size: 'small' });
    let now = 0;
    const costs = {};
    const first = playTrial(map, ['normal', 'normal'], 1, 30, costs, () => now++);
    expect(playTrial(map, ['normal', 'normal'], 1, 30)).toEqual(first);
    expect(first.actions).toBeGreaterThan(10);
    expect(costs).toMatchObject({ normal: { actions: first.actions, ms: first.actions, maxMs: 1 } });
  });
});
