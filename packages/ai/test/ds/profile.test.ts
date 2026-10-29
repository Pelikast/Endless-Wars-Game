import { describe, expect, it } from 'vitest';
import { GAME_RULES, resolveRuleset, type Unit } from '@awm/engine';
import { POWER_ROLL, profileFor, unitOrder, unitProfile } from '../../src/ds/profile.js';

const sonja = (game: 'aw1' | 'awds') => GAME_RULES[game].cos.sonja ?? null;
const unit = (id: number, type: Unit['type']): Unit => ({ id, type, owner: 0, x: 0, y: 0, hp: 100, fuel: 99, ammo: 9, done: false, dived: false, capture: 0, cargo: [], carriedBy: null, paralysed: false });
const rules = resolveRuleset({ base: 'awds' }, GAME_RULES);

describe('Dual Strike AI profiles', () => {
  it('spreads the danger limits with the turn roll (AiProfile_Randomise)', () => {
    // Template 0: Tank base 40 / spread 30, 30 / 20; infantry never in danger.
    expect(unitProfile(profileFor(null, undefined, 50), 'tank')).toMatchObject({ maxLimit: 40, sumLimit: 30, repair: 20 });
    expect(unitProfile(profileFor(null, undefined, POWER_ROLL), 'tank')).toMatchObject({ maxLimit: 55, sumLimit: 40 });
    // Roll 0, the most careful: 40 - 15, 30 - 10.
    expect(unitProfile(profileFor(null, undefined, 0), 'tank')).toMatchObject({ maxLimit: 25, sumLimit: 20 });
    expect(unitProfile(profileFor(null, undefined, 0), 'infantry')).toMatchObject({ maxLimit: 255, sumLimit: 255 });
  });

  it('gives AW1 and AW2 COs the Dual Strike CO of the same name', () => {
    expect(profileFor(sonja('aw1'), undefined, 0).hook).toBe('sonja');
    expect(profileFor(sonja('awds'), undefined, 0)).toBe(profileFor(sonja('aw1'), undefined, 0));
  });

  it("takes the map's set: its mods and a template per CO (AiProfile_BuildForPlayer)", () => {
    const kanbei = GAME_RULES.awds.cos.kanbei ?? null;
    // Set 0 plays set 1 (mods 0); set 38 (mods 36) buys no APC (unk_08[4] and [10] = 0).
    expect(profileFor(kanbei, 0, 50)).toBe(profileFor(kanbei, undefined, 50));
    expect(profileFor(kanbei, 1, 50).flags).toEqual([2, 2, 5, 10, 5, 3, 4, 10, 7, 15, 10, 10]);
    expect(profileFor(kanbei, 38, 50).flags).toEqual([2, 2, 5, 10, 0, 3, 4, 10, 7, 15, 0, 10]);
    // Set 23 gives Kanbei template 30 (bolder against indirect fire) instead of 17.
    expect(unitProfile(profileFor(kanbei, 1, 0), 'tank').sumLimit).toBe(20);
    expect(unitProfile(profileFor(kanbei, 23, 0), 'tank').sumLimit).toBe(100);
    // A CO Dual Strike lacks reads the set's first template, like a player without one.
    const sturm = GAME_RULES.aw2.cos.sturm ?? null;
    expect(profileFor(sturm, 23, 0)).toBe(profileFor(null, 23, 0));
    // Mods of the set: Victory or Death! (set 10) builds no T-Copters nor APCs.
    expect(profileFor(null, 10, 0).flags.slice(3, 5)).toEqual([0, 0]);
  });

  it('draws orders by weight, once for the life of a unit, varying with the game', () => {
    const p = profileFor(null, undefined, 0);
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
