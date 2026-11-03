import { describe, expect, it } from 'vitest';
import { pickDirectAttack } from '../../src/ds/attack.js';
import { DsRng } from '../../src/ds/random.js';
import { attackScore, HEAVY_HIT, SAFE } from '../../src/ds/score.js';
import { board, idx } from './setup.js';

describe('Dual Strike AI under a level (level-options.ts)', () => {
  it('a fearless level draws no danger maps', () => {
    const rows = ['. . . . . .'];
    const units: Parameters<typeof board>[1] = [['infantry', 0, 0, 0], ['tank', 1, 4, 0]];
    const careful = board(rows, units).actor(1);
    expect(careful.threat.max.some((v) => v > 0)).toBe(true);
    const b = board(rows, units);
    b.t.options = { fearless: true };
    const a = b.actor(1);
    expect(a.threat.max.every((v) => v === 0) && a.threat.sum.every((v) => v === 0)).toBe(true);
  });

  it('any trade: the refusal flags and the loss test no longer refuse', () => {
    const b = board(['. . . .'], [['tank', 0, 0, 0], ['infantry', 1, 2, 0], ['apc', 1, 3, 0], ['infantry', 0, 1, 0]]);
    b.t.options = { anyTrade: true };
    const [, inf, apc] = b.s.units;
    expect(attackScore(b.actor(1), idx(b, 2, 0), apc!, HEAVY_HIT)).toBeGreaterThan(0);
    expect(attackScore(b.actor(4), idx(b, 1, 0), inf!, SAFE)).toBeGreaterThan(0);
  });

  it('a stray level sometimes strikes another target than the best, the same one for the same draws', () => {
    const b = board(['. . . . .', '. . . . .', '. . . . .'], [['tank', 0, 0, 1], ['infantry', 1, 3, 0], ['artillery', 1, 3, 2]]);
    b.t.options = { stray: 100 };
    const picks = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) {
      const pick = () => {
        const a = b.actor(1);
        a.rng = new DsRng(seed);
        return JSON.stringify(pickDirectAttack(a));
      };
      expect(pick()).toBe(pick());
      picks.add(pick());
    }
    expect(picks.size).toBe(2);
  });
});
