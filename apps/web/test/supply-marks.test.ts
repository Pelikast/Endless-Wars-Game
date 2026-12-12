import { describe, expect, it } from 'vitest';
import type { GameId } from '@awm/engine';
import { DEMO_MAPS } from '../src/maps/index.js';
import { rulesFor } from '../src/game/session.js';
import { blinkMark, lowSupplies, supplyBlink, type BlinkMark, type SupplyBlink } from '../src/game/supply-marks.js';

const rules = (base: GameId) => rulesFor(DEMO_MAPS.island, base).rules;
/** What the mark's place shows frame after frame, as runs: [mark, frames]. */
function runs(blink: SupplyBlink, frames: number): [BlinkMark, number][] {
  const out: [BlinkMark, number][] = [];
  for (let f = 0; f < frames; f++) {
    const mark = blinkMark(blink, f);
    const last = out.at(-1);
    if (last && last[0] === mark) last[1]++;
    else out.push([mark, 1]);
  }
  return out;
}

describe('low supply marks', () => {
  it('AW1 and AW2: a supply is low at a third of its maximum or less (the division rounded down)', () => {
    for (const base of ['aw1', 'aw2'] as const) {
      const r = rules(base);
      // A Tank: 70 fuel, 9 shells.
      expect(lowSupplies(r, { type: 'tank', fuel: 24, ammo: 4 })).toEqual([]);
      expect(lowSupplies(r, { type: 'tank', fuel: 23, ammo: 4 })).toEqual(['fuel']);
      expect(lowSupplies(r, { type: 'tank', fuel: 24, ammo: 3 })).toEqual(['ammo']);
      expect(lowSupplies(r, { type: 'tank', fuel: 0, ammo: 0 })).toEqual(['fuel', 'ammo']);
    }
  });

  it('Dual Strike: low at half the maximum or less', () => {
    const r = rules('awds');
    expect(lowSupplies(r, { type: 'tank', fuel: 36, ammo: 5 })).toEqual([]);
    expect(lowSupplies(r, { type: 'tank', fuel: 35, ammo: 5 })).toEqual(['fuel']);
    expect(lowSupplies(r, { type: 'tank', fuel: 36, ammo: 4 })).toEqual(['ammo']);
  });

  it('never marks a supply the unit type does not carry: an Infantry has no main weapon', () => {
    for (const base of ['aw1', 'aw2', 'awds'] as const) expect(lowSupplies(rules(base), { type: 'infantry', fuel: 99, ammo: 0 })).toEqual([]);
  });

  it('marks nothing on a unit with its supplies', () => {
    expect(supplyBlink(rules('aw2'), { type: 'tank', fuel: 70, ammo: 9 }, false)).toBeNull();
    expect(supplyBlink(rules('awds'), { type: 'tank', fuel: 70, ammo: 9 }, true)).toBeNull();
  });

  it('AW1 and AW2: blinks in the top-right corner on a 50-frame loop, 40 frames on and 10 off', () => {
    const one = supplyBlink(rules('aw2'), { type: 'tank', fuel: 0, ammo: 9 }, true)!;
    expect(one.corner).toBe('topRight');
    expect(runs(one, 100)).toEqual([['fuel', 40], [null, 10], ['fuel', 40], [null, 10]]);
    const ammo = supplyBlink(rules('aw1'), { type: 'tank', fuel: 70, ammo: 1 }, false)!;
    expect(runs(ammo, 50)).toEqual([['ammo', 40], [null, 10]]);
    // Both low: fuel, then ammunition.
    const both = supplyBlink(rules('aw1'), { type: 'tank', fuel: 3, ammo: 1 }, false)!;
    expect(runs(both, 50)).toEqual([['fuel', 20], ['ammo', 20], [null, 10]]);
  });

  it('Dual Strike: blinks in the badge\'s corner on four 16-frame phases, bare for two of them', () => {
    const one = supplyBlink(rules('awds'), { type: 'tank', fuel: 0, ammo: 9 }, false)!;
    expect(one.corner).toBe('badge');
    expect(runs(one, 128)).toEqual([['fuel', 32], [null, 32], ['fuel', 32], [null, 32]]);
    const both = supplyBlink(rules('awds'), { type: 'tank', fuel: 0, ammo: 0 }, false)!;
    expect(runs(both, 64)).toEqual([['fuel', 16], ['ammo', 16], [null, 32]]);
  });

  it('Dual Strike: takes turns with the unit\'s badge (cargo, capture), which shows for two phases', () => {
    const one = supplyBlink(rules('awds'), { type: 'apc', fuel: 10, ammo: 0 }, true)!;
    expect(runs(one, 64)).toEqual([['badge', 32], ['fuel', 32]]);
    const both = supplyBlink(rules('awds'), { type: 'tank', fuel: 0, ammo: 0 }, true)!;
    expect(runs(both, 64)).toEqual([['badge', 32], ['fuel', 16], ['ammo', 16]]);
  });
});
