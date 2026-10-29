import { describe, expect, it } from 'vitest';
import { danger, underLimits } from '../../src/ds/threat.js';
import { board, idx } from './setup.js';

describe('Dual Strike AI threat maps', () => {
  it('keeps the biggest direct hit and sums indirect fire, in internal HP', () => {
    const b = board(['. . . . . . . . . .', '. . . . . . . . . .'], [
      ['tank', 0, 0, 0],
      ['tank', 1, 6, 0],
      ['artillery', 1, 6, 1],
      ['artillery', 1, 7, 1],
    ]);
    const a = b.actor(1);
    // Enemy tank (move 6) reaches x = 0 and strikes from the ring: tank on tank 55.
    expect(a.threat.max[idx(b, 1, 0)]).toBe(55);
    // Both artilleries (range 2-3) cover (4, 1): 70 + 70 on a tank.
    expect(a.threat.sum[idx(b, 4, 1)]).toBe(140);
    expect(a.threat.sum[idx(b, 0, 0)]).toBe(0);
    expect(danger(a, idx(b, 4, 1))).toBe(55 + 280);
    expect(underLimits(a, idx(b, 0, 0))).toBe(false);
  });

  it('never puts foot soldiers in danger', () => {
    const b = board(['. . .'], [['infantry', 0, 0, 0], ['tank', 1, 2, 0]]);
    const a = b.actor(1);
    expect(a.threat.max[idx(b, 1, 0)]).toBeGreaterThan(0);
    expect(underLimits(a, idx(b, 1, 0))).toBe(true);
  });
});
