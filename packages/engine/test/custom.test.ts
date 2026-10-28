import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createGame,
  describeCustomRules,
  GAME_RULES,
  MapFileError,
  parseMapFile,
  resolveRuleset,
  validateCustomRules,
  type CustomRules,
  type MapDef,
} from '../src/index.js';

const custom: CustomRules = {
  general: { luck: 0, capturePoints: 10, powers: false, repairHp: 3 },
  units: { tank: { cost: 6000, move: 7, primary: { tank: 70 } }, recon: { captures: true } },
  terrains: { plain: { defenseStars: 2 }, city: { income: 1500 } },
  moveCosts: { foot: { mountain: 1 } },
  cos: { 'awds:sami': { blocks: [{ stats: { foot: { firepower: 40 } } }] } },
};

describe('custom rules', () => {
  const exact = resolveRuleset({ base: 'awds' }, GAME_RULES);
  const rules = resolveRuleset({ base: 'awds', custom }, GAME_RULES);

  it('overrides only what is set and leaves the exact data untouched', () => {
    expect(exact.custom).toBe(false);
    expect(rules.custom).toBe(true);
    expect(rules.units.tank).toMatchObject({ cost: 6000, move: 7, ammo: 9 });
    expect(rules.units.tank?.primary?.tank).toBe(70);
    expect(rules.units.tank?.primary?.infantry).toBe(35);
    expect(rules.terrains.plain?.defenseStars).toBe(2);
    expect(rules.moveCharts.default?.foot?.mountain).toBe(1);
    expect(rules.cos['awds:sami']?.blocks[0].stats?.foot?.firepower).toBe(40);
    // The exact ruleset and the shared game data are not modified.
    expect(exact.units.tank?.cost).toBe(7000);
    expect(GAME_RULES.awds.units.tank?.cost).toBe(7000);
    expect(GAME_RULES.awds.cos.sami?.blocks[0].stats?.foot?.firepower).toBe(20);
  });

  it('validates what a map creator may send', () => {
    expect(validateCustomRules(custom, rules.cos)).toEqual([]);
    const bad = validateCustomRules(
      {
        general: { luck: -1 },
        units: { tank: { cost: -5, wings: 2 } as never, nope: {} } as never,
        moveCosts: { foot: { plain: 0 } },
        cos: { 'awds:nobody': {} },
      },
      rules.cos,
    );
    expect(bad).toEqual(
      expect.arrayContaining([
        'general.luck must be an integer from 0 to 100',
        'units.tank.cost must be an integer from 0 to 999990',
        'units.tank.wings is not a known field',
        'units.nope is not a known field',
        'moveCosts.foot.plain cannot be 0 (use -1 for impassable)',
        'cos.awds:nobody is not a known CO',
      ]),
    );
  });

  it('lists the changes for the players, skipping values equal to the game', () => {
    const changes = describeCustomRules(exact, { ...custom, units: { ...custom.units, apc: { move: 6 } } });
    expect(changes).toContainEqual({ section: 'unit', subject: 'tank', field: 'cost', from: 7000, to: 6000 });
    expect(changes).toContainEqual({ section: 'damage', subject: 'tank', field: 'primary.tank', from: 55, to: 70 });
    expect(changes).toContainEqual({ section: 'move', subject: 'foot', field: 'mountain', from: 2, to: 1 });
    expect(changes).toContainEqual({ section: 'general', subject: 'game', field: 'powers', from: true, to: false });
    expect(changes).toContainEqual({ section: 'co', subject: 'awds:sami', field: 'blocks.0.stats.foot.firepower', from: 20, to: 40 });
    expect(changes.some((c) => c.subject === 'apc')).toBe(false); // APC move is already 6
  });

  it('changes how the game plays', () => {
    const map: MapDef = {
      formatVersion: 1,
      name: 'custom',
      width: 4,
      height: 1,
      tiles: [{ terrain: 'hq', owner: 0 }, { terrain: 'city' }, { terrain: 'plain' }, { terrain: 'hq', owner: 1 }],
      units: [
        { type: 'recon', owner: 0, x: 0, y: 0 },
        { type: 'tank', owner: 0, x: 2, y: 0 },
        { type: 'tank', owner: 1, x: 3, y: 0 },
      ],
      players: [{ army: 'os', co: 'awds:andy' }, { army: 'bm' }],
      rules: { base: 'awds', custom },
    };
    const s = createGame(map, rules, 5);
    // Recon captures in one go (10 points), no luck: damage is exact.
    applyAction(s, rules, { type: 'move', unit: 1, path: [[1, 0]], then: { type: 'capture' } });
    expect(s.tiles[1]!.owner).toBe(0);
    applyAction(s, rules, { type: 'move', unit: 2, path: [], then: { type: 'attack', x: 3, y: 0 } });
    // 70% chart, HQ 4 stars: (200 - 140) * 70 / 100 = 42
    expect(s.units.find((u) => u.id === 3)!.hp).toBe(58);
    s.players[0]!.charge = 10_000;
    expect(() => applyAction(s, rules, { type: 'power', which: 'power' })).toThrow('power not available');
    applyAction(s, rules, { type: 'endTurn' });
    applyAction(s, rules, { type: 'endTurn' });
    // HQ 1000 (map default) + city 1500 (custom income) on top of the first day's 1000.
    expect(s.players[0]!.funds).toBe(1000 + 2500);
  });

  it('reports null overrides instead of crashing on them', () => {
    expect(validateCustomRules({ units: { tank: null }, cos: { 'awds:sami': null } } as never, rules.cos)).toEqual([
      'units.tank must be an object',
      'cos.awds:sami must be an object',
    ]);
    const file = JSON.stringify({
      formatVersion: 1,
      name: 'x',
      width: 5,
      height: 5,
      tiles: Array.from({ length: 25 }, () => ({ terrain: 'plain' })),
      units: [],
      players: [{ army: 'orangeStar' }, { army: 'blueMoon' }],
      rules: { base: 'awds', custom: { units: { tank: null } } },
    });
    expect(() => parseMapFile(file)).toThrow(MapFileError);
  });
});
