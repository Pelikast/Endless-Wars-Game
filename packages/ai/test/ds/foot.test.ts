import { describe, expect, it } from 'vitest';
import { STAY } from '../../src/ds/context.js';
import { moveAndAttack, moveAndCapture } from '../../src/ds/foot.js';
import { board, idx } from './setup.js';

describe('Dual Strike AI foot soldiers', () => {
  it('captures the property in reach that the bonus favours (HQ over a nearer city)', () => {
    const b = board(['. C- . H1', '. . . .'], [['infantry', 0, 0, 0], ['tank', 1, 3, 1]]);
    expect(moveAndCapture(b.actor(1))).toEqual({ dest: idx(b, 3, 0), then: { type: 'capture' } });
  });

  it('walks to the nearest property out of reach, else holds still', () => {
    const far = board(['. . . . . . . C-'], [['infantry', 0, 0, 0]]);
    expect(moveAndCapture(far.actor(1))).toBeNull();
    expect(moveAndAttack(far.actor(1))).toEqual({ dest: idx(far, 3, 0), then: { type: 'wait' } });
    // The only property is across the sea: Dual Strike's soldier waits.
    const cut = board(['. . . . ~ C1', '. . . . ~ .'], [['infantry', 0, 0, 0], ['infantry', 1, 5, 1]]);
    expect(moveAndAttack(cut.actor(1))).toBe(STAY);
  });

  it('marches at the enemy on a map with nothing to take at all', () => {
    const none = board(['. . . . . . . .'], [['infantry', 0, 0, 0], ['infantry', 1, 7, 0]]);
    expect(moveAndAttack(none.actor(1))).toEqual({ dest: idx(none, 3, 0), then: { type: 'wait' } });
  });

  it('merges into a capturing twin when their HP add up', () => {
    const b = board(['. . C-'], [['infantry', 0, 0, 0], ['infantry', 0, 2, 0]]);
    b.s.units[0]!.hp = 40;
    b.s.units[1]!.hp = 50;
    b.s.units[1]!.capture = 5;
    expect(moveAndCapture(b.actor(1))).toEqual({ dest: idx(b, 2, 0), then: { type: 'join' } });
  });

  it('favours the tile its map aims it at as if it were 4 tiles away', () => {
    const b = board(['. C- . C-', '. . . .'], [['infantry', 0, 0, 0], ['tank', 1, 3, 1]]);
    expect(moveAndCapture(b.actor(1))).toEqual({ dest: idx(b, 3, 0), then: { type: 'capture' } });
    b.s.units[0]!.aiTarget = { x: 1, y: 0 };
    expect(moveAndCapture(b.actor(1))).toEqual({ dest: idx(b, 1, 0), then: { type: 'capture' } });
  });
});
