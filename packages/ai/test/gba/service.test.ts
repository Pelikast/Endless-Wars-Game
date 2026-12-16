import { describe, expect, it } from 'vitest';
import { STAY } from '../../src/ds/context.js';
import { gbaNextAction } from '../../src/gba/turn.js';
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
  it('holds an own airport too in AW1 (0x0806515C, its table 0x083B7BC0), not in AW2', () => {
    const units: ['tank' | 'infantry', number, number, number][] = [['tank', 0, 0, 0], ['infantry', 1, 2, 0]];
    expect(guard(board(['A0 . . .'], units, { rules: { base: 'aw1' } }).actor(1))).toBe(STAY);
    expect(guard(board(['A0 . . .'], units).actor(1))).toBeNull();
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

  it('never joins a unit showing 10 HP, even when the sum stays under 100 (bench: "cannot join")', () => {
    const b = board(['. . . .'], [['tank', 0, 0, 0], ['tank', 0, 1, 0]]);
    const [weak, full] = b.s.units;
    weak!.hp = 8;
    full!.hp = 92;
    expect(serviceStep(b.actor(1))).not.toMatchObject({ then: { type: 'join' } });
  });
});
