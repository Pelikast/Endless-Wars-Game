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
});
