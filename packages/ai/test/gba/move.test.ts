import { describe, expect, it } from 'vitest';
import { STAY } from '../../src/ds/context.js';
import { canStop, endStep, moveToward } from '../../src/gba/move.js';
import type { UnitTypeId } from '@awm/engine';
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
    // The artillery at (6,0) covers its whole disc of 3 tiles, (6,1) next to it included (no min range in the bitmap): (4,2) is out of it.
    expect(dest).toBe(idx(b, 4, 2));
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
  const line = (n: number, t = '.') => [Array.from({ length: n }, () => t).join(' ')];

  // A Tank (move 6) against Rockets (range 3-5) then against a Tank (move 6): counted up to 6 + 5 and 6 + 6 + 1 tiles away.
  it.each([
    ['rockets', 11, 70, true],
    ['rockets', 12, 70, false],
    ['tank', 13, 70, true],
    ['tank', 14, 70, false],
    ['rockets', 9, 3, false],
    ['rockets', 8, 3, true],
  ] as const)('counts an enemy %s %i tiles away with %i fuel left: %s (AW1 0x080690C8)', (type, x, fuel, counted) => {
    const b = board(line(16), [['tank', 0, 0, 0], [type, 1, x, 0]]);
    b.s.units[0]!.fuel = fuel;
    expect(threatOf(b.actor(1)).some((v) => v === 1)).toBe(counted);
  });

  // Drake's ships move 6 instead of 5: a Battleship against an Artillery (range 2-3) 9 tiles away.
  it.each([
    ['aw1', false],
    ['aw2', true],
  ] as const)("%s takes the CO's move into the limit: %s (AW1 the base figures, AW2 the adjusted ones)", (base, counted) => {
    const b = board(line(12, '~'), [['battleship', 0, 0, 0], ['artillery', 1, 9, 0]], {
      rules: { base },
      players: [{ army: 'greenEarth', ai: true, co: `${base}:drake` }, { army: 'orangeStar', ai: true }],
    });
    expect(threatOf(b.actor(1)).some((v) => v === 1)).toBe(counted);
  });

  it('floods an enemy with its base move in AW1, with the acting CO\'s in AW2, whatever its fuel', () => {
    // Drake gives ships 1 more move. A Sub moves 5: from tile 10 it covers down to tile 4 with the ring, to tile 3 with his bonus.
    const reach = (base: 'aw1' | 'aw2', acting: string, enemy: string) => {
      const b = board(line(16, '~'), [['battleship', 0, 0, 0], ['sub', 1, 10, 0]], {
        rules: { base },
        players: [{ army: 'orangeStar', ai: true, co: `${base}:${acting}` }, { army: 'greenEarth', ai: true, co: `${base}:${enemy}` }],
      });
      return threatOf(b.actor(1)).indexOf(1);
    };
    expect([reach('aw1', 'andy', 'drake'), reach('aw1', 'drake', 'andy')]).toEqual([4, 4]);
    expect([reach('aw2', 'andy', 'drake'), reach('aw2', 'drake', 'andy')]).toEqual([4, 3]);
    const low = board(line(10), [['tank', 0, 0, 0], ['tank', 1, 8, 0]], { rules: { base: 'aw1' } });
    low.s.units[1]!.fuel = 1;
    expect(threatOf(low.actor(1)).indexOf(1)).toBe(1);
  });

  it('gives an indirect enemy no blind spot: the disc is flooded without its min range', () => {
    const b = board(line(8), [['tank', 0, 0, 0], ['artillery', 1, 4, 0]], { rules: { base: 'aw1' } });
    expect([...threatOf(b.actor(1))]).toEqual([0, 1, 1, 1, 1, 1, 1, 1]);
  });

  it("counts a cruiser's fire on a dived Sub, never a battleship's: the type masks ignore dives and damage", () => {
    const reach = (type: UnitTypeId) => {
      const b = board(['~ ~ ~ ~ ~ ~'], [['sub', 0, 0, 0], [type, 1, 5, 0]], { rules: { base: 'aw1' } });
      b.s.units[0]!.dived = true;
      return threatOf(b.actor(1))[idx(b, 3, 0)];
    };
    expect([reach('cruiser'), reach('battleship')]).toEqual([1, 0]);
  });

  // The type table's masks (+0x1C & +0x1D; AW1 +0x16 & +0x17), whatever the damage table says.
  it.each([
    ['infantry', 'infantry', false], // 55 damage, mask 0
    ['mech', 'infantry', true],
    ['mech', 'tCopter', false], // machine gun
    ['tank', 'bCopter', false], // machine gun
    ['tank', 'cruiser', false], // 5 damage, land only
    ['artillery', 'cruiser', true],
    ['artillery', 'sub', false], // 60 damage, not submarines
    ['antiAir', 'bCopter', true],
    ['cruiser', 'bCopter', false], // 115 damage, submarines only
    ['battleship', 'bCopter', true], // no weapon against it
    ['bCopter', 'bCopter', false], // 65 damage
  ] as const)('%s against %s is a threat: %s', (enemy, actor, counted) => {
    for (const base of ['aw1', 'aw2'] as const) {
      const b = board(line(10), [[actor, 0, 0, 0], [enemy, 1, 5, 0]], { rules: { base } });
      expect(threatOf(b.actor(1)).some((v) => v === 1)).toBe(counted);
    }
  });

  // Ground mask, no weapon: max range 0 is not the direct test's 1, so its fire is a flood of radius 0 (AW1 0x08068FC4,
  // AW2 0x08062622), and the distance filter adds nothing to the actor's limit (Tank: 6).
  it.each([
    [6, [6]],
    [7, []],
  ] as const)('an APC %i tiles away threatens its own tile only, up to the limit of the unit alone', (x, tiles) => {
    const b = board(line(10), [['tank', 0, 0, 0], ['apc', 1, x, 0]]);
    const threat = threatOf(b.actor(1));
    expect([...threat.keys()].filter((i) => threat[i] === 1)).toEqual(tiles);
  });
});
