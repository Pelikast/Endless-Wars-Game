import { describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset, unitById, type Action, type MapDef, type MapUnitPlacement, type TerrainId } from '../src/index.js';

/**
 * A Lander with two units sails from the west end of a strip of sea to the shoal in its middle,
 * with land north and south of it: two tiles to drop on, one tile away from where it arrives and
 * three from where it starts, so whatever stands there is in the fog when the order is given.
 */
function beach(extra: MapUnitPlacement[] = [], fog = true) {
  const rows: TerrainId[][] = [
    ['plain', 'plain', 'plain', 'plain', 'plain'],
    ['sea', 'sea', 'shoal', 'sea', 'sea'],
    ['plain', 'plain', 'plain', 'plain', 'plain'],
  ];
  const map: MapDef = {
    formatVersion: 1,
    name: 'beach',
    width: 5,
    height: 3,
    tiles: rows.flat().map((terrain) => ({ terrain })),
    units: [{ type: 'lander', owner: 0, x: 0, y: 1, cargo: [{ type: 'infantry' }, { type: 'mech' }] }, { type: 'infantry', owner: 1, x: 4, y: 0 }, ...extra],
    players: [{ army: 'orangeStar' }, { army: 'blueMoon' }],
    rules: { base: 'aw2' },
    fog,
  };
  const rules = resolveRuleset(map.rules, GAME_RULES);
  const s = createGame(map, rules, 1);
  const lander = s.units.find((u) => u.type === 'lander')!;
  const [inf, mech] = lander.cargo as [number, number];
  const unload = (drops: { unit: number; x: number; y: number }[]): Action => ({ type: 'move', unit: lander.id, path: [[1, 1], [2, 1]], then: { type: 'unload', drops } });
  return { s, rules, lander, inf, mech, unload };
}

const north = (unit: number) => ({ unit, x: 2, y: 0 });
const south = (unit: number) => ({ unit, x: 2, y: 2 });
const ENEMY_NORTH: MapUnitPlacement = { type: 'tank', owner: 1, x: 2, y: 0 };

describe('unload onto a unit hidden by fog (AW1 0x08029A50: the step out is a move, checked like one)', () => {
  it('leaves the unit aboard, stops the drops and marks the transport trapped, without an error', () => {
    const g = beach([ENEMY_NORTH]);
    const events = applyAction(g.s, g.rules, g.unload([north(g.inf), south(g.mech)]));
    expect(g.lander.cargo).toEqual([g.inf, g.mech]);
    expect(unitById(g.s, g.mech)!.carriedBy).toBe(g.lander.id);
    expect(g.lander).toMatchObject({ x: 2, y: 1, done: true });
    expect(events).toEqual([{ type: 'moved', unit: g.lander.id, path: [[1, 1], [2, 1]], trapped: true }]);
  });

  it('keeps the drop made before the trap', () => {
    const g = beach([ENEMY_NORTH]);
    const events = applyAction(g.s, g.rules, g.unload([south(g.inf), north(g.mech)]));
    expect(g.lander.cargo).toEqual([g.mech]);
    expect(unitById(g.s, g.inf)).toMatchObject({ x: 2, y: 2, carriedBy: null, done: true });
    expect(events[0]).toMatchObject({ type: 'moved', trapped: true });
  });

  it('still refuses a tile held by a unit the player sees', () => {
    // A scout two tiles west of the enemy sees it.
    const g = beach([ENEMY_NORTH, { type: 'recon', owner: 0, x: 0, y: 0 }]);
    expect(() => applyAction(g.s, g.rules, g.unload([north(g.inf)]))).toThrow('drop tile occupied');
  });

  it('refuses an occupied tile without fog', () => {
    const g = beach([ENEMY_NORTH], false);
    expect(() => applyAction(g.s, g.rules, g.unload([north(g.inf)]))).toThrow('drop tile occupied');
  });

  it('refuses two units dropped on the same tile', () => {
    const g = beach();
    expect(() => applyAction(g.s, g.rules, g.unload([north(g.inf), north(g.mech)]))).toThrow('drop tile occupied');
  });
});
