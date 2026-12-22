import { describe, expect, it } from 'vitest';
import { STAY } from '../../src/ds/context.js';
import { canStop, endStep, moveToward } from '../../src/gba/move.js';
import { threatOf } from '../../src/gba/threat.js';
import { board, idx, profileWith } from './setup.js';

describe('GBA AI stops (sub_08059674, modes.md § 3)', () => {
  it('never stops on a neutral property, its own base, or an enemy property far from an enemy HQ (except soldiers)', () => {
    const b = board(['C- b0 A0 C1 . . .', '. . . . . . H1'], [['tank', 0, 4, 0], ['infantry', 0, 4, 1], ['bCopter', 0, 5, 1]]);
    const tank = b.actor(1);
    expect([0, 1, 2, 3, 4].map((x) => canStop(tank, idx(b, x, 0)))).toEqual([false, false, false, false, true]);
    // Within two tiles of a living enemy HQ, any unit may stop on an enemy property.
    b.s.tiles[idx(b, 5, 0)] = { ...b.s.tiles[idx(b, 3, 0)]! };
    expect(canStop(tank, idx(b, 5, 0))).toBe(true);
    expect(canStop(b.actor(2), idx(b, 3, 0))).toBe(true);
    // Air units may hold their own airport; any unit may during a service move.
    expect(canStop(b.actor(3), idx(b, 2, 0))).toBe(true);
    tank.serviceMove = true;
    expect(canStop(tank, idx(b, 1, 0))).toBe(true);
  });
});

describe('GBA AI end step (sub_0805F7B8)', () => {
  it('stays on a tile it may hold, else moves to the most stars + 20 − cost', () => {
    const b = board(['. b0 F . .'], [['tank', 0, 1, 0]]);
    expect(endStep(b.actor(1))).toEqual({ dest: idx(b, 2, 0), then: { type: 'wait' } });
    const c = board(['. . F . .'], [['tank', 0, 1, 0]]);
    expect(endStep(c.actor(1))).toBe(STAY);
  });
});

describe('GBA AI move toward a goal (sub_080591E4)', () => {
  // The tank at (0,1) heads for (6,1); an enemy artillery covers the middle row.
  const rows = ['. . . . . . .', '. . . . . . .', '. . . . . . .'];
  const units: ['tank' | 'artillery', number, number, number][] = [['tank', 0, 0, 1], ['artillery', 1, 6, 0]];

  it('walks straight at the goal when not careful, the later tile on ties', () => {
    const b = board(rows, units);
    expect(moveToward(b.actor(1, 99), idx(b, 6, 2))).toEqual({ dest: idx(b, 5, 2), then: { type: 'wait' } });
  });

  it('keeps off threatened tiles when careful (row[1] ≥ roll), and careful 0 is still careful at roll 0', () => {
    const b = board(rows, units, { players: [{ army: 'orangeStar', ai: true, gbaAiProfile: profileWith({ tank: { careful: 0 } }) }, { army: 'blueMoon' }] });
    const careful = moveToward(b.actor(1, 0), idx(b, 6, 2));
    expect(careful).not.toBe(STAY);
    const dest = careful && careful !== STAY ? careful.dest : -1;
    // The artillery at (6,0) fires 2-3 tiles away: (5,2) is covered, (6,1) next to it is not, and is as near the goal.
    expect(dest).toBe(idx(b, 6, 1));
    expect(moveToward(b.actor(1, 1), idx(b, 6, 2))).toEqual({ dest: idx(b, 5, 2), then: { type: 'wait' } });
  });

  it('finds no tile when every nearer tile is threatened and the unit is careful', () => {
    const b = board(['. . . . .'], [['tank', 0, 0, 0], ['tank', 1, 4, 0]], {
      players: [{ army: 'orangeStar', ai: true, gbaAiProfile: profileWith({ tank: { careful: 50 } }) }, { army: 'blueMoon' }],
    });
    // The enemy tank can hit every tile: careful, the tank finds none, and outside a service move the caller goes on.
    expect(moveToward(b.actor(1, 10), idx(b, 4, 0))).toBeNull();
    // Not careful, it walks up to the enemy.
    expect(moveToward(b.actor(1, 60), idx(b, 4, 0))).toEqual({ dest: idx(b, 3, 0), then: { type: 'wait' } });
  });
});

describe('GBA AI threat bitmap (AW1 0x08068E18, attack.md § 5)', () => {
  it("counts a battleship's fire on a dived Sub: the type masks ignore the dive", () => {
    const b = board(['~ ~ ~ ~ ~ ~'], [['sub', 0, 0, 0], ['battleship', 1, 5, 0]], { rules: { base: 'aw1' } });
    b.s.units[0]!.dived = true;
    expect(threatOf(b.actor(1))[idx(b, 3, 0)]).toBe(1);
  });
});
