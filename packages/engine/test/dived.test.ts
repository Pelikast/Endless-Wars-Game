import { describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset, unitById, type Action, type MapDef, type MapUnitPlacement, type UnitTypeId } from '../src/index.js';

const W = 6;

/**
 * Open sea, two rows, clear weather unless said otherwise: a Cruiser with a B-Copter at the west end
 * of the first row, and an enemy three tiles east of it, dived (or hidden) unless said otherwise.
 */
function strait(type: UnitTypeId = 'sub', { x = 3, dived = true, extra = [] as MapUnitPlacement[], fog = false, base = 'aw2' as 'aw2' | 'awds' } = {}) {
  const map: MapDef = {
    formatVersion: 1,
    name: 'strait',
    width: W,
    height: 2,
    tiles: Array.from({ length: W * 2 }, () => ({ terrain: 'sea' as const })),
    units: [{ type: 'cruiser', owner: 0, x: 0, y: 0, cargo: [{ type: 'bCopter' }] }, { type, owner: 1, x, y: 0 }, ...extra],
    players: [{ army: 'orangeStar' }, { army: 'blueMoon' }],
    rules: { base },
    fog,
  };
  const rules = resolveRuleset(map.rules, GAME_RULES);
  const s = createGame(map, rules, 1);
  const cruiser = s.units.find((u) => u.type === 'cruiser')!;
  const copter = cruiser.cargo[0]!;
  s.units.find((u) => u.owner === 1)!.dived = dived;
  const move = (to: number, then: Extract<Action, { type: 'move' }>['then'] = { type: 'wait' }): Action => ({
    type: 'move',
    unit: cruiser.id,
    path: Array.from({ length: to }, (_, i) => [i + 1, 0] as [number, number]),
    then,
  });
  return { s, rules, cruiser, copter, move };
}

// AW1's trap check (0x0802FAE8, AW2 0x0802E7C8) reads every unit, and the range and drop targets read
// the units the army sees (0x08023EB0 takes dived units out of them): fog is not asked.
describe('a unit the army does not see, without fog', () => {
  it.each([
    ['a dived Sub', 'sub' as const, 'aw2' as const],
    ['a hidden Stealth', 'stealth' as const, 'awds' as const],
  ])('traps a move that runs into %s', (_, type, base) => {
    const g = strait(type, { base });
    const events = applyAction(g.s, g.rules, g.move(4));
    expect(events).toEqual([{ type: 'moved', unit: g.cruiser.id, path: [[1, 0], [2, 0]], trapped: true }]);
    expect(g.cruiser).toMatchObject({ x: 2, y: 0, done: true });
  });

  it('only lets the trapped unit wait', () => {
    const g = strait();
    expect(() => applyAction(g.s, g.rules, g.move(3, { type: 'supply' }))).toThrow('trapped');
  });

  it('keeps the copter aboard a Cruiser that drops it onto a dived Sub', () => {
    const g = strait();
    const events = applyAction(g.s, g.rules, g.move(2, { type: 'unload', drops: [{ unit: g.copter, x: 3, y: 0 }] }));
    expect(events).toEqual([{ type: 'moved', unit: g.cruiser.id, path: [[1, 0], [2, 0]], trapped: true }]);
    expect(unitById(g.s, g.copter)!.carriedBy).toBe(g.cruiser.id);
    expect(g.cruiser.done).toBe(true);
  });
});

describe('a unit the army sees', () => {
  it.each([false, true])('is still refused in the way of a move (fog %s)', (fog) => {
    // Next to the Cruiser's start, so the fog does not hide it either.
    const g = strait('sub', { x: 1, dived: false, fog });
    expect(() => applyAction(g.s, g.rules, g.move(2))).toThrow('path goes through an enemy');
  });

  it('is a dived Sub with one of the army next to it: in the way and on the drop tile', () => {
    const scout: MapUnitPlacement = { type: 'battleship', owner: 0, x: 3, y: 1 };
    const g = strait('sub', { extra: [scout] });
    expect(() => applyAction(g.s, g.rules, g.move(4))).toThrow('path goes through an enemy');
    expect(() => applyAction(g.s, g.rules, g.move(2, { type: 'unload', drops: [{ unit: g.copter, x: 3, y: 0 }] }))).toThrow('drop tile occupied');
  });

  it('is a surfaced Sub on the drop tile', () => {
    const g = strait('sub', { dived: false });
    expect(() => applyAction(g.s, g.rules, g.move(2, { type: 'unload', drops: [{ unit: g.copter, x: 3, y: 0 }] }))).toThrow('drop tile occupied');
  });
});
