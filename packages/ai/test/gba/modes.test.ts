import { describe, expect, it } from 'vitest';
import { FALLBACK, modeGoal, propertyGoal, runMode, searchFlood } from '../../src/gba/modes.js';
import { sectorValue } from '../../src/gba/sectors.js';
import { board, idx } from './setup.js';

const place = (type: 'tank' | 'infantry' | 'artillery', owner: number, x: number, y: number, aiMode?: number) => ({ type, owner, x, y, ...(aiMode !== undefined ? { aiMode } : {}) });

describe('GBA AI modes (sub_0805F4CC, modes.md § 5)', () => {
  const rows = ['H0 . . . . . . . . . . H1', '. . . . . . . . . . . .'];

  it('mode 0 does nothing: no action, the unit stays available', () => {
    const b = board(rows, [], { units: [place('tank', 0, 3, 1, 0), place('tank', 1, 10, 1, 0)] });
    expect(runMode(b.actor(1))).toBeNull();
  });

  it('mode 1 marches on the nearest living enemy HQ', () => {
    const b = board(rows, [], { units: [place('tank', 0, 3, 1, 1), place('infantry', 1, 11, 1, 0)] });
    expect(runMode(b.actor(1, 99))).toEqual({ dest: idx(b, 9, 1), then: { type: 'wait' } });
  });

  it('mode 7 defends its own HQ: the nearest tile 1-5 steps from it with the most stars', () => {
    const b = board(rows, [], { units: [place('tank', 0, 9, 1, 7), place('infantry', 1, 11, 1, 0)] });
    expect(runMode(b.actor(1, 99))).toEqual({ dest: idx(b, 3, 1), then: { type: 'wait' } });
  });

  it('mode 4 hunts the nearest enemy it hits for at least 50 base damage', () => {
    const b = board(rows, [], { units: [place('tank', 0, 0, 1, 4), place('artillery', 1, 11, 1, 0), place('tank', 1, 8, 0, 0)] });
    // Tank against Tank: 55 base damage, against Artillery 70: the nearer tank is the goal; (6,1) and (5,0) are as near, the later wins.
    const o = runMode(b.actor(1, 99));
    expect(o).toMatchObject({ then: { type: 'wait' } });
    expect(o && o !== 'stay' ? [o.dest % b.s.width, Math.floor(o.dest / b.s.width)] : null).toEqual([6, 1]);
  });

  it("mode 4 hunts from 42 base damage in AW1 (× 120 % reaches 50) and from 50 in AW2", () => {
    // Recon against APC: 45 base damage in both games.
    const units = [{ type: 'recon' as const, owner: 0, x: 0, y: 1, aiMode: 4 }, { type: 'apc' as const, owner: 1, x: 6, y: 1 }];
    const goal = (base: 'aw1' | 'aw2') => {
      const b = board(rows, [], { units, rules: { base } });
      const a = b.actor(1);
      return { found: modeGoal(a, searchFlood(a), false), apc: idx(b, 6, 1) };
    };
    const aw1 = goal('aw1');
    expect(aw1.found).toBe(aw1.apc);
    expect(goal('aw2').found).toBe(FALLBACK);
  });

  // An Artillery hits a Cruiser for more than HUNT_DAMAGE and can never enter the sea; the Cruiser cannot hurt it.
  it.each(['aw1', 'aw2'] as const)('%s: mode 4 heads for a target on ground it cannot enter by plain distance', (base) => {
    const sea = '~ ~ ~ ~ ~ ~ ~ ~';
    const b = board(['. . . . . . . .', sea, sea, sea], [], { units: [place('artillery', 0, 0, 0, 4), { type: 'cruiser', owner: 1, x: 7, y: 3 }], rules: { base } });
    // Past the first ring (0x79), the move by the unit's own costs is skipped: it would find no way there at all.
    expect(runMode(b.actor(1, 99))).toEqual({ dest: idx(b, 5, 0), then: { type: 'wait' } });
  });

  it('mode 3 sends at most n + 1 units of a class to each property (n = units / min(divisor, enemy holdings))', () => {
    const b = board(['C- . . . C-', '. . . . .'], [], { units: [place('tank', 0, 1, 1, 3), place('tank', 1, 4, 1, 0)] });
    const a = b.actor(1);
    const plane = searchFlood(a);
    // One own direct unit, divisor 3, enemy holdings 1 (no property + 1): n = 1, so the nearer city takes two tanks, the next one goes on.
    expect(propertyGoal(a, plane, true)).toBe(idx(b, 0, 0));
    expect(propertyGoal(a, plane, true)).toBe(idx(b, 0, 0));
    expect(propertyGoal(a, plane, true)).toBe(idx(b, 4, 0));
  });
});

describe('GBA AI sector grid (sub_080627F4, AW1 0x080692E8, modes.md § 8)', () => {
  const rows = [Array.from({ length: 24 }, () => '.').join(' ')];
  /** The sector value around column x for the army of player 0, with one enemy Infantry. */
  const strength = (base: 'aw1' | 'aw2') => {
    const b = board(rows, [['tank', 0, 12, 0], ['infantry', 1, 1, 0]], { rules: { base } });
    // Weapon 0 only: Infantry, whose only weapon is the machine gun, adds nothing; the Tank's 75 against Infantry is its machine gun too.
    const primary = Object.values(b.rules.units).reduce((sum, st) => sum + (st.primary?.infantry ?? 0), 0);
    return { got: sectorValue(b.t, 1, 0), expected: 100 * primary };
  };

  it.each(['aw1', 'aw2'] as const)('%s: reads the first weapon only (machine guns add nothing)', (base) => {
    const { got, expected } = strength(base);
    expect(got).toBe(expected);
  });

  // The Infantry boarded the APC in column 1, which then drove to column 21.
  it.each([
    ['aw1', false, true],
    ['aw2', false, true],
    ['aw1', true, false],
    ['aw2', true, false],
  ] as const)('%s, bugs fixed %s: a carried enemy counts at its boarding tile: %s', (base, fixBugs, counted) => {
    const b = board(rows, [['tank', 0, 12, 0], ['infantry', 1, 1, 0], ['apc', 1, 21, 0]], { rules: { base } });
    const [, cargo, apc] = b.s.units;
    cargo!.carriedBy = apc!.id;
    apc!.cargo = [cargo!.id];
    if (fixBugs) b.s.fixBugs = ['phantomCargo'];
    expect(sectorValue(b.t, 1, 0) > 0).toBe(counted);
  });
});
