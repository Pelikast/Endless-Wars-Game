import { describe, expect, it } from 'vitest';
import { applyAction, unitById, type UnitTypeId } from '@awm/engine';
import { newActor, newTurn, type Actor } from '../../src/gba/context.js';
import { FALLBACK, modeGoal, runMode, searchFlood } from '../../src/gba/modes.js';
import { threatOf } from '../../src/gba/threat.js';
import { board, idx, type Board } from './setup.js';

/**
 * The phantom soldier of the GBA games: a unit on board keeps the coordinates of
 * its boarding tile, and the lists without a carried test still see it there.
 */

const rows = ['. . . . . . . . . . . . . .', '. . . . . . . . . . . . . .'];
const wooded = [rows[0]!, '. . . . . . . . . F . . . .'];

interface Scenario {
  base: 'aw1' | 'aw2';
  /** The computer's unit that decides, at (0,1). */
  actor: UnitTypeId;
  cargo: 'infantry' | 'mech';
  fixBugs?: boolean;
  fog?: boolean;
  /** One more computer Infantry, the only one near enough to see anything far off in fog. */
  scout?: [number, number];
}

/** The enemy soldier boards the APC at (9,1) from (8,1), the APC drives to (13,1), and the computer's turn starts. */
function drivenAway({ base, actor, cargo, fixBugs, fog, scout }: Scenario): { b: Board; a: Actor } {
  const units: [UnitTypeId, number, number, number][] = [[actor, 0, 0, 1], [cargo, 1, 8, 1], ['apc', 1, 9, 1]];
  if (scout) units.push(['infantry', 0, ...scout]);
  // In fog the boarding tile is a wood: on open ground the computer would see it without any scout.
  const b = board(fog ? wooded : rows, units, { rules: { base }, fog: fog ?? false });
  if (fixBugs) b.s.fixBugs = true;
  applyAction(b.s, b.rules, { type: 'endTurn' });
  applyAction(b.s, b.rules, { type: 'move', unit: 2, path: [[9, 1]], then: { type: 'load' } });
  applyAction(b.s, b.rules, { type: 'move', unit: 3, path: [[10, 1], [11, 1], [12, 1], [13, 1]], then: { type: 'wait' } });
  applyAction(b.s, b.rules, { type: 'endTurn' });
  const a = newActor(newTurn(b.s, b.rules, base), unitById(b.s, 1)!, 0);
  a.roll = 99;
  return { b, a };
}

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
