import { describe, expect, it } from 'vitest';
import { applyAction } from '@awm/engine';
import { newActor } from '../../src/gba/context.js';
import { tryUsePower } from '../../src/gba/power.js';
import { siloTarget } from '../../src/gba/silo.js';
import { gbaNextAction } from '../../src/gba/turn.js';
import { board, idx } from './setup.js';

const eagle = (game: 'aw1' | 'aw2') => {
  const b = board(['. . . . . . H1'], [['tank', 0, 0, 0], ['infantry', 1, 6, 0]], {
    rules: { base: game },
    players: [{ army: 'greenEarth', co: `${game}:eagle`, ai: true }, { army: 'blueMoon', ai: true }],
  });
  b.s.players[0]!.charge = 1_000_000;
  return b;
};

describe('GBA AI powers (power.md)', () => {
  it('AW2 Eagle: the Super only at the last check (sub_0805C1D8), never at the first', () => {
    const b = eagle('aw2');
    expect(tryUsePower(b.t, 'first', 0, 0)).not.toEqual({ type: 'power', which: 'superPower' });
    expect(tryUsePower(b.t, 'last', 17, 0)).toEqual({ type: 'power', which: 'superPower' });
  });

  it('AW1 has no Super and no draw: Eagle uses Lightning Strike at the second check only (0x0806325C)', () => {
    const b = eagle('aw1');
    expect(tryUsePower(b.t, 'first', 0, 0)).toBeNull();
    expect(tryUsePower(b.t, 'last', 16, 0)).toEqual({ type: 'power', which: 'power' });
  });

  it('after the last-check power every refreshed unit is queued again from phase 1 (the phase counter reset)', () => {
    const b = eagle('aw1');
    const tank = b.s.units.find((u) => u.type === 'tank')!;
    tank.done = true;
    const power = gbaNextAction(b.s, b.rules, 'aw1');
    expect(power).toMatchObject({ type: 'power', which: 'power', memo: { at: 1 } });
    applyAction(b.s, b.rules, power);
    expect(tank.done).toBe(false);
    expect(gbaNextAction(b.s, b.rules, 'aw1')).not.toMatchObject({ type: 'power' });
  });
});

describe('GBA AI missile silos (AW2 sub_0805C290)', () => {
  it('targets the enemy whose blast hurts the enemy most and the army least, and fires from a reachable silo', () => {
    const rows = ['. S . . . . . . . H1', '. . . . . . . . . .'];
    const b = board(rows, [['infantry', 0, 0, 0], ['tank', 1, 5, 0], ['tank', 1, 7, 0], ['tank', 1, 7, 1], ['infantry', 1, 9, 1]]);
    const a = newActor(b.t, b.s.units[0]!, 1);
    expect(siloTarget(a)).toBe(idx(b, 7, 0));
    expect(gbaNextAction(b.s, b.rules, 'aw2')).toMatchObject({ unit: 1, path: [[1, 0]], then: { type: 'launch' } });
  });

  it('AW1 has no silo picker and draws nothing', () => {
    const b = board(['. S . H1'], [['infantry', 0, 0, 0], ['tank', 1, 3, 0]], { rules: { base: 'aw1' } });
    expect(siloTarget(newActor(b.t, b.s.units[0]!, 1))).toBeNull();
  });
});
