import { describe, expect, it } from 'vitest';
import { STAY } from '../../src/ds/context.js';
import { findAttackTile, moveTowardTile, moveToSafestTile } from '../../src/ds/tiles.js';
import { board, idx } from './setup.js';

describe('Dual Strike AI tiles', () => {
  it('strikes from the side out of the enemy fire', () => {
    const b = board(['. . . . . .', '. . . . . .', '. . . . . .'], [
      ['tank', 0, 1, 1],
      ['infantry', 1, 3, 1],
      ['artillery', 1, 0, 0],
    ]);
    // The artillery (range 2-3) covers the nearest sides (2, 1) and (3, 0), not (3, 2).
    expect(findAttackTile(b.actor(1), idx(b, 3, 1))).toBe(idx(b, 3, 2));
  });

  it('walks toward a destination but never into fire over its limits', () => {
    const b = board(['. . . . . . . . . . . .'], [['tank', 0, 0, 0], ['rockets', 1, 11, 0]]);
    const tank = b.actor(1);
    // Rockets (3-5) cover x = 6..8: the tank stops at x = 5, out of range.
    expect(moveTowardTile(tank, idx(b, 11, 0))).toEqual({ dest: idx(b, 5, 0), then: { type: 'wait' } });
  });

  it('stays put when its own tile is the safest', () => {
    const b = board(['. . . .'], [['infantry', 0, 0, 0]]);
    expect(moveToSafestTile(b.actor(1))).toBe(STAY);
  });
});
