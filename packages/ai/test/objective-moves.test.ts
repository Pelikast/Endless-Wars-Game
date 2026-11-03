import { describe, expect, it } from 'vitest';
import { createGame, GAME_RULES, resolveRuleset } from '@awm/engine';
import { dsNextAction } from '../src/ds/turn.js';
import { objectiveMoves } from '../src/objective-moves.js';
import { searchAction } from '../src/search.js';
import { map } from './maps.js';

describe('moves straight at the mission objectives (the searching levels)', () => {
  it('walks the soldier nearest to the tile to take toward it, and captures once on it', () => {
    const m = map(['H0 . . . . . . C- . H1'], [['infantry', 0, 1, 0], ['tank', 0, 2, 0], ['infantry', 1, 9, 0]], {
      objectives: [{ type: 'capture', player: 0, tiles: [{ x: 7, y: 0 }] }],
    });
    const rules = resolveRuleset(m.rules, GAME_RULES);
    const s = createGame(m, rules, 1);
    const inf = s.units.find((u) => u.type === 'infantry' && u.owner === 0)!;
    // The tank cannot capture: only the soldier moves, three tiles (its move), then waits.
    expect(objectiveMoves(s, rules)).toEqual([{ type: 'move', unit: inf.id, path: [[2, 0], [3, 0], [4, 0]], then: { type: 'wait' } }]);
    inf.x = 6;
    expect(objectiveMoves(s, rules)).toEqual([{ type: 'move', unit: inf.id, path: [[7, 0]], then: { type: 'capture' } }]);
    // The other side has no objective of its own here.
    s.current = 1;
    expect(objectiveMoves(s, rules)).toEqual([]);
  });

  it('fires at a structure to destroy when one is in range', () => {
    const m = map(['H0 . . X X X', '. . . X X X', '. . . X X X', '. . . . . H1'], [['tank', 0, 1, 2], ['infantry', 1, 5, 3]], {
      structures: [{ type: 'blackObelisk', x: 3, y: 0, owner: 1 }],
      objectives: [{ type: 'destroyStructures', player: 0, kind: 'blackObelisk' }],
    });
    const rules = resolveRuleset(m.rules, GAME_RULES);
    const s = createGame(m, rules, 1);
    const [move] = objectiveMoves(s, rules);
    expect(move).toMatchObject({ type: 'move', then: { type: 'attack', x: 4, y: 2 } });
  });

  it('fires at a pipe seam to break when one is in range', () => {
    const m = map(['H0 . . . . . . . . H1'], [['mdTank', 0, 1, 0], ['infantry', 1, 9, 0]], {
      objectives: [{ type: 'destroySeams', player: 0 }],
    });
    m.tiles[6] = { terrain: 'pipeSeam' };
    const rules = resolveRuleset(m.rules, GAME_RULES);
    const s = createGame(m, rules, 1);
    expect(objectiveMoves(s, rules)).toEqual([{ type: 'move', unit: s.units[0]!.id, path: [[2, 0], [3, 0], [4, 0], [5, 0]], then: { type: 'attack', x: 6, y: 0 } }]);
  });

  it('is a candidate of the search, which stays deterministic', () => {
    const m = map(['H0 . . . . . . C- . H1'], [['infantry', 0, 1, 0], ['infantry', 1, 9, 0]], {
      objectives: [{ type: 'capture', player: 0, tiles: [{ x: 7, y: 0 }] }],
    });
    const rules = resolveRuleset(m.rules, GAME_RULES);
    const pick = () => searchAction(createGame(m, rules, 1), rules, { alternatives: [], others: 1 }, (s, r, game) => dsNextAction(s, r, 'assault', { game }), (s, r, game) => dsNextAction(s, r, 'general', { game }));
    expect(pick()).toEqual(pick());
  });
});
