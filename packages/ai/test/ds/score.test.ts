import { describe, expect, it } from 'vitest';
import { attackScore, HEAVY_HIT, SAFE } from '../../src/ds/score.js';
import { board, idx } from './setup.js';

describe('Dual Strike AI attack score', () => {
  it('values a good trade and refuses the ones the flags forbid', () => {
    const b = board(['. . . .'], [['tank', 0, 0, 0], ['infantry', 1, 2, 0], ['apc', 1, 3, 0], ['infantry', 0, 1, 0]]);
    const tank = b.actor(1);
    const [, inf, apc] = b.s.units;
    expect(attackScore(tank, idx(b, 1, 0), inf!)).toBeGreaterThan(0);
    // An empty APC is no heavy hit.
    expect(attackScore(tank, idx(b, 2, 0), apc!, HEAVY_HIT)).toBe(0);
    // Infantry on infantry takes a counter of 10 HP or more: not a safe hit.
    const own = b.actor(4);
    expect(attackScore(own, idx(b, 1, 0), inf!)).toBeGreaterThan(0);
    expect(attackScore(own, idx(b, 1, 0), inf!, SAFE)).toBe(0);
  });

  it('weighs a capture of its own HQ far above a plain hit', () => {
    const b = board(['. . H0', '. . .'], [['tank', 0, 0, 0], ['infantry', 1, 2, 0]]);
    const tank = b.actor(1);
    const inf = b.s.units[1]!;
    const plain = attackScore(tank, idx(b, 1, 0), inf);
    inf.capture = 10;
    expect(attackScore(tank, idx(b, 1, 0), inf)).toBeGreaterThan(plain * 8);
  });
});
