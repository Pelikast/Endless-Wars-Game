import { describe, expect, it } from 'vitest';
import { unitById } from '@awm/engine';
import type { Actor } from '../../src/gba/context.js';
import { FALLBACK, modeGoal, runMode, searchFlood } from '../../src/gba/modes.js';
import { threatOf } from '../../src/gba/threat.js';
import { drivenAway, idx } from './setup.js';

/**
 * The phantom soldier of the GBA games: a unit on board keeps the coordinates of
 * its boarding tile, and the lists without a carried test still see it there.
 */

const goalOf = (a: Actor) => modeGoal(a, searchFlood(a), false);

describe('GBA phantom soldier (a carried unit counted at its boarding tile)', () => {
  it('the engine leaves a carried unit on its boarding tile when the transport drives away', () => {
    const { b } = drivenAway({ base: 'aw1', actor: 'infantry', cargo: 'infantry' });
    expect(unitById(b.s, 2)).toMatchObject({ carriedBy: 3, x: 9, y: 1 });
    expect(unitById(b.s, 3)).toMatchObject({ x: 13, y: 1 });
  });

  // An Infantry hits Infantry for 55 and an APC for 14: the carried soldier is its only possible target (modes.md § 5).
  it.each(['aw1', 'aw2'] as const)('%s: mode 4 heads for the boarding tile, and not with the bugs fixed', (base) => {
    const original = drivenAway({ base, actor: 'infantry', cargo: 'infantry' });
    original.a.mode = 4;
    expect(goalOf(original.a)).toBe(idx(original.b, 9, 1));
    expect(runMode(original.a)).toEqual({ dest: idx(original.b, 3, 1), then: { type: 'wait' } });
    const fixed = drivenAway({ base, actor: 'infantry', cargo: 'infantry', fixBugs: true });
    fixed.a.mode = 4;
    expect(goalOf(fixed.a)).toBe(FALLBACK);
  });

  it('the fog test looks at the boarding tile, not at where the transport is', () => {
    const seen = (scout: [number, number]) => {
      const { b, a } = drivenAway({ base: 'aw1', actor: 'infantry', cargo: 'infantry', fog: true, scout });
      a.mode = 4;
      return { goal: goalOf(a), boarding: idx(b, 9, 1) };
    };
    const atBoarding = seen([9, 0]);
    expect(atBoarding.goal).toBe(atBoarding.boarding);
    // This scout sees the APC at (13,1), not (9,1): the carried soldier is not a target.
    expect(seen([13, 0]).goal).toBe(FALLBACK);
  });

  // A Mech moves 2 and hits a Tank: from (9,1) it threatens up to (6,1), and the APC carrying it is unarmed.
  it.each([
    ['aw1', false, [false, true, true]],
    ['aw1', true, [false, false, false]],
    ['aw2', false, [false, false, false]],
  ] as const)('%s, bugs fixed %s: the threat bitmap around the boarding tile', (base, fixBugs, expected) => {
    const { b, a } = drivenAway({ base, actor: 'tank', cargo: 'mech', fixBugs });
    const threat = threatOf(a);
    expect([5, 6, 9].map((x) => threat[idx(b, x, 1)] === 1)).toEqual(expected);
  });
});
