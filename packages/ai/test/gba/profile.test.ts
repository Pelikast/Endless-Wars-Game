import { describe, expect, it } from 'vitest';
import { modeOf, rollMode } from '../../src/gba/profile.js';
import { board } from './setup.js';

const row = (modes: number[]) => ({ risk: 100, careful: 0, fuel: 20, repairHp: 20, modes, buyWeight: 0 });

describe('GBA AI modes of units (sub_08061178, AW1 0x08067B78)', () => {
  it('takes the first threshold above the roll, skipping 255, and 1 when none is above', () => {
    const five = row([20, 40, 60, 80, 100, 255, 255]);
    expect([0, 19, 20, 59, 99].map((r) => rollMode(five, 'aw2', 'tank', r))).toEqual([1, 1, 2, 3, 5]);
    // AW1 Md Tank rows end 80, 236: one bought Md Tank in five rolls mode 6 (modes.md § 9).
    expect(rollMode(row([20, 30, 40, 60, 80, 236, 0]), 'aw1', 'mdTank', 85)).toBe(6);
    expect(rollMode(row([20, 255, 30, 255, 255, 255, 255]), 'aw2', 'tank', 25)).toBe(3);
    expect(rollMode(row([10, 255, 255, 255, 255, 255, 255]), 'aw2', 'tank', 50)).toBe(1);
  });

  it('gives soldiers mode 0 and other types mode 1 when the first threshold is 255', () => {
    const none = row([255, 255, 255, 255, 255, 255, 255]);
    expect(rollMode(none, 'aw2', 'infantry', 3)).toBe(0);
    expect(rollMode(none, 'aw1', 'mech', 3)).toBe(0);
    expect(rollMode(none, 'aw2', 'tank', 3)).toBe(1);
  });

  it('AW2 tests the type index (sub_08061178 `type - 1 <= 2`: Md Tank too), AW1 the type (0x08067B78 `type <= 2`)', () => {
    const none = row([255, 255, 255, 255, 255, 255, 255]);
    expect(rollMode(none, 'aw2', 'mdTank', 3)).toBe(0);
    expect(rollMode(none, 'aw1', 'mdTank', 3)).toBe(1);
  });

  it("keeps a placed unit's mode (AW2 byte 9, AW1 always 0) and rolls the others once for their life", () => {
    const b = board(['. . .'], [['tank', 0, 0, 0], ['tank', 0, 2, 0]], {
      units: [{ type: 'tank', owner: 0, x: 0, y: 0, aiMode: 0 }, { type: 'tank', owner: 0, x: 2, y: 0 }],
    });
    const [placed, rolled] = b.s.units;
    expect(modeOf(b.t, placed!)).toBe(0);
    const m = modeOf(b.t, rolled!);
    expect(m).toBeGreaterThanOrEqual(1);
    expect(m).toBeLessThanOrEqual(5);
    b.s.day = 5;
    expect(modeOf(b.t, rolled!)).toBe(m);
  });
});
