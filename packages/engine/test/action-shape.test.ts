import { describe, expect, it } from 'vitest';
import { ActionError, applyAction, createGame, GAME_RULES, resolveRuleset, type Action, type MapDef } from '../src/index.js';

/** Actions as a modified client may send them: numbers as text pass arithmetic and miss every strict comparison. */
const field = (): MapDef => ({
  formatVersion: 1,
  name: 'field',
  width: 4,
  height: 3,
  tiles: Array.from({ length: 12 }, (_, i) => (i === 0 ? { terrain: 'base', owner: 0 } : { terrain: 'plain' })),
  units: [{ type: 'infantry', owner: 0, x: 1, y: 1 }, { type: 'infantry', owner: 1, x: 3, y: 1 }],
  players: [{ army: 'orangeStar' }, { army: 'blueMoon' }],
  rules: { base: 'aw2' },
  startingFunds: 5000,
});

const MALFORMED: Record<string, unknown> = {
  'a text coordinate in the path': { type: 'move', unit: 1, path: [[1, '2']], then: { type: 'wait' } },
  'a fraction in the path': { type: 'move', unit: 1, path: [[1.5, 1]], then: { type: 'wait' } },
  'a path that is no list': { type: 'move', unit: 1, path: 'x', then: { type: 'wait' } },
  'a step with one coordinate': { type: 'move', unit: 1, path: [[1]], then: { type: 'wait' } },
  'a text unit': { type: 'move', unit: '1', path: [], then: { type: 'wait' } },
  'no follow-up': { type: 'move', unit: 1, path: [] },
  'a text target': { type: 'move', unit: 1, path: [[2, 1]], then: { type: 'attack', x: '3', y: 1 } },
  'drops that are no list': { type: 'move', unit: 1, path: [], then: { type: 'unload', drops: null } },
  'a text drop': { type: 'move', unit: 1, path: [], then: { type: 'unload', drops: [{ unit: 2, x: 1, y: '1' }] } },
  'a text building site': { type: 'build', x: 0, y: '0', unitType: 'infantry' },
  'an unknown power': { type: 'power', which: 'none' },
};

describe('the shape of an action', () => {
  for (const [name, action] of Object.entries(MALFORMED)) {
    it(`refuses ${name} and leaves the game as it was`, () => {
      const map = field();
      const rules = resolveRuleset(map.rules, GAME_RULES);
      const s = createGame(map, rules, 1);
      const before = structuredClone(s);
      expect(() => applyAction(s, rules, action as Action)).toThrow(ActionError);
      expect(s).toEqual(before);
    });
  }

  it('lets the same orders through with whole numbers', () => {
    const map = field();
    const rules = resolveRuleset(map.rules, GAME_RULES);
    const s = createGame(map, rules, 1);
    applyAction(s, rules, { type: 'build', x: 0, y: 0, unitType: 'infantry' });
    applyAction(s, rules, { type: 'move', unit: 1, path: [[2, 1]], then: { type: 'attack', x: 3, y: 1 } });
    expect(s.units.find((u) => u.id === 1)).toMatchObject({ x: 2, y: 1, done: true });
  });
});
