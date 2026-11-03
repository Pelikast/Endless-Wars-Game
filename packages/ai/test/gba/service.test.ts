import { describe, expect, it } from 'vitest';
import { STAY } from '../../src/ds/context.js';
import { guard, serviceStep } from '../../src/gba/service.js';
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
});

describe('GBA AI service pre-step (sub_0805E9DC)', () => {
  it('under row[3] HP, goes to the nearest own city or base and waits there', () => {
    const b = board(['. . . C0 . b0'], [['tank', 0, 0, 0]]);
    b.s.units[0]!.hp = 15;
    expect(serviceStep(b.actor(1))).toEqual({ dest: idx(b, 3, 0), then: { type: 'wait' } });
    b.s.units[0]!.hp = 60;
    expect(serviceStep(b.actor(1))).toBeNull();
  });

  it('a copter low on fuel boards an own Cruiser with a free slot within its move (sub_0805E87C, sub_0805A268)', () => {
    const b = board(['. . ~ ~ ~ ~'], [['bCopter', 0, 0, 0], ['cruiser', 0, 4, 0]]);
    b.s.units[0]!.fuel = 5;
    expect(serviceStep(b.actor(1))).toEqual({ dest: idx(b, 4, 0), then: { type: 'load' } });
  });

  it('at 50 HP or less, first joins the healthiest own unit of its type it can reach (sum ≤ 100)', () => {
    const b = board(['. . . C0'], [['tank', 0, 0, 0], ['tank', 0, 1, 0], ['tank', 0, 2, 0]]);
    const [weak, a, c] = b.s.units;
    weak!.hp = 15; // 15 + 90 > 100: the 90 HP tank cannot take it.
    a!.hp = 50;
    c!.hp = 90;
    expect(serviceStep(b.actor(1))).toEqual({ dest: idx(b, 1, 0), then: { type: 'join' } });
  });

  it('never joins a unit showing 10 HP, even when the sum stays under 100 (bench: "cannot join")', () => {
    const b = board(['. . . .'], [['tank', 0, 0, 0], ['tank', 0, 1, 0]]);
    const [weak, full] = b.s.units;
    weak!.hp = 8;
    full!.hp = 92;
    expect(serviceStep(b.actor(1))).not.toMatchObject({ then: { type: 'join' } });
  });
});
