import { describe, expect, it } from 'vitest';
import type { MapDef, UnitTypeId } from '@awm/engine';
import { fires } from '../../src/gba/context.js';
import { soldierStep } from '../../src/gba/foot.js';
import { board, type Board } from './setup.js';

const ROWS = ['. . . . .', '. . . . .'];
const place = (type: UnitTypeId, owner: number, x: number, y: number) => ({ type, owner, x, y });

/** A soldier (id 1) beside an enemy infantry, on a map with no property, with its row's `risk` set. */
function duel(game: 'aw1' | 'aw2', risk: number, extra: Partial<MapDef> = {}, unit: UnitTypeId = 'infantry'): Board {
  const b = board(ROWS, [], { rules: { base: game }, units: [place(unit, 0, 0, 0), place('infantry', 1, 1, 0)], ...extra });
  b.t.rows.set(unit, { ...b.t.profile.rows[unit]!, risk });
  return b;
}

const attacks = (b: Board, roll: number) => {
  const o = soldierStep(b.actor(1, roll));
  return o !== null && o !== 'stay' && o.then.type === 'attack';
};

describe('soldier fire test (phase 9: AW1 0x08064C66 blo, AW2 sub_0805DFF4 bhi)', () => {
  it('AW1 soldiers attack when row[0] < roll', () => {
    const b = duel('aw1', 90);
    expect(attacks(b, 91)).toBe(true);
    expect(attacks(b, 99)).toBe(true);
    expect(attacks(b, 90)).toBe(false);
    expect(attacks(b, 10)).toBe(false);
  });

  it('AW1 soldiers with row[0] = 100 never attack without a CO power', () => {
    const b = duel('aw1', 100);
    for (const roll of [0, 50, 99]) expect(attacks(b, roll)).toBe(false);
  });

  it('AW1 soldiers attack at any roll while a CO power runs', () => {
    const b = duel('aw1', 100);
    b.s.players[0]!.powerState = 'power';
    expect(attacks(b, 5)).toBe(true);
  });

  it('AW2 soldiers attack when row[0] > roll', () => {
    const b = duel('aw2', 90);
    expect(attacks(b, 89)).toBe(true);
    expect(attacks(b, 0)).toBe(true);
    expect(attacks(b, 90)).toBe(false);
    expect(attacks(b, 95)).toBe(false);
    expect(attacks(duel('aw2', 100), 99)).toBe(true);
  });

  it('with the original game\'s bugs fixed AW1 soldiers fire on AW2\'s test (row[0] > roll)', () => {
    const b = duel('aw1', 90);
    b.s.fixBugs = true;
    expect(attacks(b, 89)).toBe(true);
    expect(attacks(b, 0)).toBe(true);
    expect(attacks(b, 90)).toBe(false);
    expect(attacks(b, 95)).toBe(false);
    const never = duel('aw1', 0);
    never.s.fixBugs = true;
    for (const roll of [0, 50, 99]) expect(attacks(never, roll)).toBe(false);
    const always = duel('aw1', 100);
    always.s.fixBugs = true;
    expect(attacks(always, 99)).toBe(true);
  });

  it('the fix changes nothing for AW2 soldiers', () => {
    const b = duel('aw2', 90);
    b.s.fixBugs = true;
    expect(attacks(b, 89)).toBe(true);
    expect(attacks(b, 90)).toBe(false);
    expect(attacks(b, 95)).toBe(false);
  });

  it('the indirect test keeps row[0] > roll in both games (AW1 0x08064874 bhi, AW2 sub_0805DB0C)', () => {
    for (const game of ['aw1', 'aw2'] as const) {
      const b = duel(game, 90, {}, 'artillery');
      expect(fires(b.actor(1, 89))).toBe(true);
      expect(fires(b.actor(1, 90))).toBe(false);
      expect(fires(b.actor(1, 95))).toBe(false);
    }
  });
});
