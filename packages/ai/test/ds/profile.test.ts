import { describe, expect, it } from 'vitest';
import { GAME_RULES, type Unit } from '@awm/engine';
import { profileFor, roll, unitOrder, unitProfile } from '../../src/ds/profile.js';

const sonja = (game: 'aw1' | 'awds') => GAME_RULES[game].cos.sonja ?? null;
const unit = (id: number, type: Unit['type']): Unit => ({ id, type, owner: 0, x: 0, y: 0, hp: 100, fuel: 99, ammo: 9, done: false, dived: false, capture: 0, cargo: [], carriedBy: null, paralysed: false });

describe('Dual Strike AI profiles', () => {
  it('takes the danger limits at the middle of their roll, the top one once a power is on', () => {
    // Template 0: Tank base 40 / spread 30, 30 / 20; infantry never in danger.
    const calm = profileFor(null, false);
    expect(unitProfile(calm, 'tank')).toMatchObject({ maxLimit: 40, sumLimit: 30, repair: 20 });
    expect(unitProfile(calm, 'infantry')).toMatchObject({ maxLimit: 255, sumLimit: 255 });
    expect(unitProfile(profileFor(null, true), 'tank')).toMatchObject({ maxLimit: 55, sumLimit: 40 });
  });

  it('gives AW1 and AW2 COs the Dual Strike CO of the same name', () => {
    expect(profileFor(sonja('aw1'), false).hook).toBe('sonja');
    expect(profileFor(sonja('awds'), false)).toBe(profileFor(sonja('aw1'), false));
  });

  it('draws fixed numbers and orders that follow the weights', () => {
    expect(roll(3, 7)).toBe(roll(3, 7));
    const p = profileFor(null, false);
    expect(unitOrder(p, unit(1, 'infantry'))).toBe(0);
    // Rockets: 90 % order 0, 10 % order 5.
    const orders = Array.from({ length: 400 }, (_, i) => unitOrder(p, unit(i + 1, 'rockets')));
    expect(new Set(orders)).toEqual(new Set([0, 5]));
    expect(orders.filter((o) => o === 5).length).toBeGreaterThan(15);
    expect(orders.filter((o) => o === 5).length).toBeLessThan(80);
  });
});
