import { type MapDef, type UnitTypeId } from '@awm/engine';
import { describe, expect, it } from 'vitest';
import { STAY } from '../../src/ds/context.js';
import { gbaNextAction } from '../../src/gba/turn.js';
import { footJoin, guard, serviceStep } from '../../src/gba/service.js';
import { board, idx } from './setup.js';

describe('GBA AI guard (sub_0805E5AC)', () => {
  it('holds an own city while an enemy Infantry is within 3 Infantry steps, not for a Mech', () => {
    const b = board(['C0 . . . .'], [['tank', 0, 0, 0], ['infantry', 1, 3, 0]]);
    expect(guard(b.actor(1))).toBe(STAY);
    const m = board(['C0 . . . .'], [['tank', 0, 0, 0], ['mech', 1, 3, 0]]);
    expect(guard(m.actor(1))).toBeNull();
    const far = board(['C0 . . . .'], [['tank', 0, 0, 0], ['infantry', 1, 4, 0]]);
    expect(guard(far.actor(1))).toBeNull();
  });
  it('holds an own airport too in AW1 (0x0806515C, its table 0x083B7BC0), not in AW2', () => {
    const units: ['tank' | 'infantry', number, number, number][] = [['tank', 0, 0, 0], ['infantry', 1, 2, 0]];
    expect(guard(board(['A0 . . .'], units, { rules: { base: 'aw1' } }).actor(1))).toBe(STAY);
    expect(guard(board(['A0 . . .'], units).actor(1))).toBeNull();
  });
});

/**
 * The flood of the guard (0x0806515C / AW2 0x0805E5AC calls it with type 1, radius 3, flag 0) is run from the city, and a
 * tile costs what entering it costs an Infantry: the enemy's own tile counts, the city's does not. So the Infantry's own
 * view (its way into the city) can differ from the original's answer.
 */
describe.each(['aw1', 'aw2'] as const)('GBA AI guard flood, %s rules', (game) => {
  const rules = { rules: { base: game } };
  const holds = (rows: string[], enemy: [number, number], extra: Partial<MapDef> = {}, others: [UnitTypeId, number, number, number][] = []) => {
    const b = board(rows, [['tank', 0, 0, 0], ['infantry', 1, enemy[0], enemy[1]], ...others], { ...rules, ...extra });
    return guard(b.actor(1)) === STAY;
  };

  it('a mountain costs 2 from the city: an Infantry on the second mountain does not draw the guard, one step closer does', () => {
    // From the city 2 + 2 = 4 > 3, while the Infantry's own walk onto the city (1 + 2 = 3) would fit.
    expect(holds(['C0 M M .'], [2, 0])).toBe(false);
    expect(holds(['C0 M M .'], [1, 0])).toBe(true);
    expect(holds(['C0 M . .'], [2, 0])).toBe(true);
  });

  it('a river costs an Infantry 2: two rivers away is out of the guard, one river (or a river and a plain) is in', () => {
    expect(holds(['C0 r r .'], [2, 0])).toBe(false);
    expect(holds(['C0 r r .'], [1, 0])).toBe(true);
    expect(holds(['C0 r . .'], [2, 0])).toBe(true);
    expect(holds(['C0 r . .'], [3, 0])).toBe(false);
  });

  it('is not stopped by units: the flood passes through own and enemy units on the way', () => {
    expect(holds(['C0 . . .'], [3, 0], {}, [['tank', 0, 1, 0], ['tank', 1, 2, 0]])).toBe(true);
  });

  it('sees an enemy Infantry in the fog: the original tests the unit map, not what the army sees', () => {
    const b = board(['C0 . . . .'], [['tank', 0, 0, 0], ['infantry', 1, 3, 0]], { ...rules, fog: true });
    b.t.view.vis.fill(0);
    b.t.view.vis[idx(b, 0, 0)] = 1;
    expect(guard(b.actor(1))).toBe(STAY);
  });

  it('ignores a carried Infantry, which is not on the unit map', () => {
    const b = board(['C0 . . . .'], [['tank', 0, 0, 0], ['apc', 1, 4, 0], ['infantry', 1, 4, 0]], rules);
    b.s.units[2]!.carriedBy = b.s.units[1]!.id;
    expect(guard(b.actor(1))).toBeNull();
  });
});

describe('GBA AI service pre-step (sub_0805E9DC)', () => {
  it('under row[3] HP, goes to the nearest own city or base and waits there', () => {
    const b = board(['. . . C0 . b0'], [['tank', 0, 0, 0]]);
    const tank = b.s.units[0]!;
    tank.hp = 15;
    tank.aiService = 'repair';
    expect(serviceStep(b.actor(1))).toEqual({ dest: idx(b, 3, 0), then: { type: 'wait' } });
    // The state stays until a turn starts over 91 HP: a repairing unit at 60 HP still goes.
    tank.hp = 60;
    expect(serviceStep(b.actor(1))).toEqual({ dest: idx(b, 3, 0), then: { type: 'wait' } });
    delete tank.aiService;
    expect(serviceStep(b.actor(1))).toBeNull();
  });

  it('lets a hurt unit on its own city fire when it never entered repair (the owner\'s game of 16/12/2026)', () => {
    // « It's War! »: Olaf's 5 HP Artillery on its city at 2 tiles from a Recon left at 2 HP, and its 5 HP Rockets.
    const b = board(['. . C0'], [['artillery', 0, 2, 0], ['recon', 1, 0, 0]], { rules: { base: 'aw1' } });
    b.s.units[0]!.hp = 50;
    b.s.units[1]!.hp = 17;
    expect(gbaNextAction(b.s, b.rules, 'aw1')).toMatchObject({ unit: 1, then: { type: 'attack', x: 0, y: 0 } });
  });

  it('a copter low on fuel boards an own Cruiser with a free slot within its move (sub_0805E87C, sub_0805A268)', () => {
    const b = board(['. . ~ ~ ~ ~'], [['bCopter', 0, 0, 0], ['cruiser', 0, 4, 0]]);
    b.s.units[0]!.fuel = 5;
    b.s.units[0]!.aiService = 'supply';
    expect(serviceStep(b.actor(1))).toEqual({ dest: idx(b, 4, 0), then: { type: 'load' } });
  });

  it('at 50 HP or less, first joins the healthiest own unit of its type it can reach (sum ≤ 100)', () => {
    const b = board(['. . . C0'], [['tank', 0, 0, 0], ['tank', 0, 1, 0], ['tank', 0, 2, 0]]);
    const [weak, a, c] = b.s.units;
    weak!.hp = 15; // 15 + 90 > 100: the 90 HP tank cannot take it.
    weak!.aiService = 'repair';
    a!.hp = 50;
    c!.hp = 90;
    expect(serviceStep(b.actor(1))).toEqual({ dest: idx(b, 1, 0), then: { type: 'join' } });
  });

  it('joins a unit showing 10 HP when the sum stays under 100 in AW1 (0x080655B8 tests none), never in AW2', () => {
    const weakest = (game: 'aw1' | 'aw2') => {
      const b = board(['. . . .'], [['tank', 0, 0, 0], ['tank', 0, 1, 0]], { rules: { base: game } });
      const [weak, full] = b.s.units;
      weak!.hp = 8;
      full!.hp = 92;
      weak!.aiService = 'repair';
      return serviceStep(b.actor(1));
    };
    expect(weakest('aw1')).toEqual({ dest: 1, then: { type: 'join' } });
    expect(weakest('aw2')).not.toMatchObject({ then: { type: 'join' } });
  });
});

/** Two Infantry, the joiner beside a hurt one on a neutral city. */
describe('GBA AI foot join (sub_0805E440; AW1 0x08065068)', () => {
  const join = (game: 'aw1' | 'aw2', target: number, joiner: number) => {
    const b = board(['. C- .'], [['infantry', 0, 0, 0], ['infantry', 0, 1, 0]], { rules: { base: game } });
    b.s.units[0]!.hp = joiner;
    b.s.units[1]!.hp = target;
    return footJoin(b.actor(1));
  };
  const joins = { dest: 1, then: { type: 'join' } };

  it('AW2 joins up to 10 shown HP together, AW1 up to 120 raw HP (0x0806510A)', () => {
    for (const [target, joiner] of [[55, 55], [61, 51], [75, 45]] as const) {
      expect(join('aw1', target, joiner)).toEqual(joins);
      expect(join('aw2', target, joiner)).toBeNull();
    }
    expect(join('aw1', 76, 45)).toBeNull();
    expect(join('aw2', 76, 45)).toBeNull();
    expect(join('aw2', 50, 50)).toEqual(joins);
  });

  it('takes a unit showing 10 HP in AW1, whose join accepts it, and passes over it in AW2', () => {
    expect(join('aw1', 91, 29)).toEqual(joins);
    const first = (game: 'aw1' | 'aw2') => {
      const b = board(['. C- C-'], [['infantry', 0, 0, 0], ['infantry', 0, 1, 0], ['infantry', 0, 2, 0]], { rules: { base: game } });
      b.s.units[0]!.hp = 25;
      b.s.units[1]!.hp = 95;
      b.s.units[2]!.hp = 70;
      return footJoin(b.actor(1));
    };
    expect(first('aw1')).toEqual(joins);
    expect(first('aw2')).toEqual({ dest: 2, then: { type: 'join' } });
  });
});
