import { describe, expect, it } from 'vitest';
import { GAME_RULES, resolveRuleset, type Unit } from '@awm/engine';
import { POWER_ROLL, profileFor, unitOrder, unitProfile } from '../../src/ds/profile.js';

const sonja = (game: 'aw1' | 'awds') => GAME_RULES[game].cos.sonja ?? null;
const unit = (id: number, type: Unit['type']): Unit => ({ id, type, owner: 0, x: 0, y: 0, hp: 100, fuel: 99, ammo: 9, done: false, dived: false, capture: 0, cargo: [], carriedBy: null, paralysed: false });
const rules = resolveRuleset({ base: 'awds' }, GAME_RULES);

describe('Dual Strike AI profiles', () => {
  it('spreads the danger limits with the turn roll (AiProfile_Randomise)', () => {
    // Template 0: Tank base 40 / spread 30, 30 / 20; infantry never in danger.
    expect(unitProfile(profileFor(null, 50), 'tank')).toMatchObject({ maxLimit: 40, sumLimit: 30, repair: 20 });
    expect(unitProfile(profileFor(null, POWER_ROLL), 'tank')).toMatchObject({ maxLimit: 55, sumLimit: 40 });
    // Roll 0, the most careful: 40 - 15, 30 - 10.
    expect(unitProfile(profileFor(null, 0), 'tank')).toMatchObject({ maxLimit: 25, sumLimit: 20 });
    expect(unitProfile(profileFor(null, 0), 'infantry')).toMatchObject({ maxLimit: 255, sumLimit: 255 });
  });

  it('gives AW1 and AW2 COs the Dual Strike CO of the same name', () => {
    expect(profileFor(sonja('aw1'), 0).hook).toBe('sonja');
    expect(profileFor(sonja('awds'), 0)).toBe(profileFor(sonja('aw1'), 0));
  });

  it('draws orders by weight, once for the life of a unit, varying with the game', () => {
    const p = profileFor(null, 0);
    expect(unitOrder(p, rules, unit(1, 'infantry'), 1)).toBe(0);
    expect(unitOrder(p, rules, unit(1, 'battleship'), 1)).toBe(0);
    // Rockets: 90 % order 0, 10 % order 5.
    const orders = Array.from({ length: 400 }, (_, i) => unitOrder(p, rules, unit(i + 1, 'rockets'), 1));
    expect(new Set(orders)).toEqual(new Set([0, 5]));
    expect(orders.filter((o) => o === 5).length).toBeGreaterThan(15);
    expect(orders.filter((o) => o === 5).length).toBeLessThan(80);
    expect(orders).toEqual(Array.from({ length: 400 }, (_, i) => unitOrder(p, rules, unit(i + 1, 'rockets'), 1)));
    const tanks = (game: number) => Array.from({ length: 50 }, (_, i) => unitOrder(p, rules, unit(i + 1, 'tank'), game));
    expect(tanks(1)).not.toEqual(tanks(2));
  });
});
