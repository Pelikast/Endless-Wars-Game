import { describe, expect, it } from 'vitest';
import { createGame, GAME_RULES, resolveRuleset } from '@awm/engine';
import { evaluate } from '../src/evaluate.js';
import { map } from './maps.js';

describe('position value of the searches', () => {
  const m = map(['C0 C- C1 .'], [['tank', 0, 3, 0], ['infantry', 1, 1, 0]]);
  const rules = resolveRuleset(m.rules, GAME_RULES);

  it('counts units at cost times HP (the enemy a tenth more) and the cities each side holds', () => {
    const s = createGame(m, rules, 1);
    // Tank 7000 against Infantry 1000 x 1.1; one city each.
    expect(evaluate(s, rules, 0)).toBeCloseTo(7000 - 1100);
    s.units[0]!.hp = 50;
    expect(evaluate(s, rules, 0)).toBeCloseTo(3500 - 1100);
    expect(evaluate(s, rules, 1)).toBeCloseTo(1000 - 3500 * 1.1);
  });

  it("counts a capture under way as that share of the property, for the capturer's side", () => {
    const s = createGame(m, rules, 1);
    const before = evaluate(s, rules, 0);
    s.units[1]!.capture = 1;
    s.tiles[1]!.capturePoints = 10;
    expect(evaluate(s, rules, 0)).toBeCloseTo(before - 3000 * 0.6 * 0.5);
  });

  it('is everything or nothing once the game is decided', () => {
    const s = createGame(m, rules, 1);
    s.winnerTeam = s.players[1]!.team;
    expect(evaluate(s, rules, 0)).toBe(-1e12);
    expect(evaluate(s, rules, 1)).toBe(1e12);
  });

  it("counts each side's progress with its mission objectives: tiles to take, the closest capturer pulled toward them", () => {
    const m2 = map(['C0 . . . C1 .'], [['infantry', 0, 0, 0], ['infantry', 1, 5, 0]], { objectives: [{ type: 'capture', player: 0, tiles: [{ x: 4, y: 0 }] }] });
    const r2 = resolveRuleset(m2.rules, GAME_RULES);
    const s = createGame(m2, r2, 1);
    const far = evaluate(s, r2, 0);
    const farForOther = evaluate(s, r2, 1);
    s.units[0]!.x = 3;
    // Three tiles closer to the city to take; the other side sees the same progress against it.
    expect(evaluate(s, r2, 0) - far).toBeCloseTo(3 * 300);
    expect(evaluate(s, r2, 1) - farForOther).toBeCloseTo(-3 * 300);
    s.units[0]!.x = 4;
    s.units[0]!.capture = 1;
    s.tiles[4]!.capturePoints = 10;
    // Half captured: half the objective, nobody left to pull.
    expect(evaluate(s, r2, 0) - far).toBeCloseTo(4 * 300 + 20000 / 2 + 3000 * 0.6 * 0.5);
  });

  it('counts the HP taken off the pipe seams to break and pulls the units that can hit them', () => {
    const m4 = map(['H0 . . . . . . H1'], [['mdTank', 0, 1, 0], ['infantry', 1, 7, 0]], { objectives: [{ type: 'destroySeams', player: 0 }] });
    m4.tiles[5] = { terrain: 'pipeSeam' };
    const r4 = resolveRuleset(m4.rules, GAME_RULES);
    const s = createGame(m4, r4, 1);
    const start = evaluate(s, r4, 0);
    s.units[0]!.x = 3;
    expect(evaluate(s, r4, 0) - start).toBeCloseTo(2 * 300);
    s.tiles[5]!.hp = 33;
    expect(evaluate(s, r4, 0) - start).toBeCloseTo(2 * 300 + (20000 * 66) / 99);
  });

  it('counts the HP taken off the structures to destroy and pulls the units that can hit them', () => {
    const tiles = ['H0 . . . X X X', '. . . . X X X', '. . . . X X X', '. . . . . . H1'];
    const m3 = map(tiles, [['tank', 0, 0, 1], ['infantry', 1, 6, 3]], {
      structures: [{ type: 'blackObelisk', x: 4, y: 0, owner: 1 }],
      objectives: [{ type: 'destroyStructures', player: 0, kind: 'blackObelisk' }],
    });
    const r3 = resolveRuleset(m3.rules, GAME_RULES);
    const s = createGame(m3, r3, 1);
    const start = evaluate(s, r3, 0);
    s.structures[0]!.hp = s.structures[0]!.maxHp / 2;
    expect(evaluate(s, r3, 0) - start).toBeCloseTo(20000 / 2);
    s.units[0]!.x = 2;
    expect(evaluate(s, r3, 0) - start).toBeCloseTo(20000 / 2 + 2 * 300);
  });

  it('is unchanged on a map without objectives', () => {
    const s = createGame(m, rules, 1);
    expect(s.objectives).toEqual([]);
    expect(evaluate(s, rules, 0)).toBeCloseTo(7000 - 1100);
  });
});
