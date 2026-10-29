import { describe, expect, it } from 'vitest';
import { tryUsePower } from '../../src/ds/power.js';
import { dsNextAction } from '../../src/ds/turn.js';
import { board } from './setup.js';

describe('Dual Strike AI powers', () => {
  it('uses the Super Power at the first check only, for a CO with that hook', () => {
    const b = board(['. . . .'], [['tank', 0, 0, 0], ['tank', 1, 3, 0]], {
      players: [{ army: 'orangeStar', co: 'awds:max', ai: true }, { army: 'blueMoon', ai: true }],
    });
    b.s.players[0]!.charge = 100000;
    expect(tryUsePower(b.t, { index: 2, first: true, last: false })).toEqual({ type: 'power', which: 'superPower' });
    expect(tryUsePower(b.t, { index: 26, first: false, last: true })).toBeNull();
  });

  it('never wastes a CO without a hook (no CO)', () => {
    const b = board(['. .'], [['tank', 0, 0, 0]]);
    expect(tryUsePower(b.t, { index: 2, first: true, last: false })).toBeNull();
  });

  it('knows Colin by his id: with a factory he spends his CO Power before his Super', () => {
    const b = board(['b0 . . .'], [['tank', 0, 0, 0], ['tank', 1, 3, 0]], {
      players: [{ army: 'orangeStar', co: 'awds:colin', ai: true }, { army: 'blueMoon', ai: true }],
    });
    b.s.players[0]!.charge = 100000;
    expect(tryUsePower(b.t, { index: 2, first: true, last: false })).toEqual({ type: 'power', which: 'power' });
  });

  it("Easy never checks its powers", () => {
    const b = board(['. . . .'], [['tank', 0, 0, 0], ['tank', 1, 3, 0]], {
      players: [{ army: 'orangeStar', co: 'awds:max', ai: true }, { army: 'blueMoon', ai: true }],
    });
    b.s.players[0]!.charge = 100000;
    expect(dsNextAction(b.s, b.rules)).toEqual({ type: 'power', which: 'superPower' });
    expect(dsNextAction(b.s, b.rules, 'defense', { noPowers: true }).type).not.toBe('power');
  });
});
