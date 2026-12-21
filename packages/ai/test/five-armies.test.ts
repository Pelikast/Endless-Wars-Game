import { describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset, type MapDef } from '@awm/engine';
import { nextAiAction } from '../src/index.js';
import { map } from './maps.js';

/** A map with all five armies: an HQ, a base and two units each, the fifth being Black Hole. */
const FIVE = (extra: Partial<MapDef> = {}) =>
  map(
    [
      'H0 b0 . . . . . . b1 H1',
      '. . . F . . F . . .',
      '. C- . . M M . . C- .',
      '. . . . . . . . . .',
      'b2 H2 . . C- C- . . H3 b3',
      '. . . . . . . . . .',
      '. . . F . . F . . .',
      '. . . . H4 b4 . . . .',
    ],
    [
      ['infantry', 0, 1, 1],
      ['tank', 0, 2, 2],
      ['infantry', 1, 8, 1],
      ['tank', 1, 7, 2],
      ['infantry', 2, 1, 5],
      ['tank', 2, 2, 5],
      ['infantry', 3, 8, 5],
      ['tank', 3, 7, 5],
      ['infantry', 4, 4, 6],
      ['tank', 4, 5, 6],
    ],
    {
      players: [
        { army: 'orangeStar', ai: true },
        { army: 'blueMoon', ai: true },
        { army: 'greenEarth', ai: true },
        { army: 'yellowComet', ai: true },
        { army: 'blackHole', ai: true },
      ],
      ...extra,
    },
  );

const rules = resolveRuleset({ base: 'awds' }, GAME_RULES);
const GAMES = ['aw1', 'aw2', 'awds'] as const;

describe('a map with five armies', () => {
  it.each(GAMES)('plays every army in turn with the computer, legal actions only (%s rules)', (base) => {
    const rules = resolveRuleset({ base }, GAME_RULES);
    const s = createGame(FIVE({ rules: { base } }), rules, 3);
    expect(s.players.map((p) => p.army)).toEqual(['orangeStar', 'blueMoon', 'greenEarth', 'yellowComet', 'blackHole']);
    const actors = new Set<number>();
    for (let n = 0; n < 700 && s.winnerTeam === null; n++) {
      actors.add(s.current);
      applyAction(s, rules, nextAiAction(s, rules, 'normal')); // throws if the AI ever proposes an illegal action
    }
    expect([...actors].sort()).toEqual([0, 1, 2, 3, 4]);
    expect(s.day).toBeGreaterThan(1);
  });

  it('plays four armies against Black Hole and ends when it is out', () => {
    const s = createGame(FIVE({ players: FIVE().players.map((p, i) => ({ ...p, team: i === 4 ? 1 : 0 })) }), rules, 5);
    for (let n = 0; n < 300 && s.winnerTeam === null; n++) {
      if (s.current === 4) {
        applyAction(s, rules, { type: 'resign' });
        break;
      }
      applyAction(s, rules, nextAiAction(s, rules, 'normal'));
    }
    expect(s.players[4]!.defeated).toBe(true);
    expect(s.winnerTeam).toBe(0);
  });

  it('skips an army that resigned, and ends the game when one army is left', () => {
    const s = createGame(FIVE(), rules, 7);
    const order: number[] = [];
    for (let n = 0; n < 8; n++) {
      order.push(s.current);
      applyAction(s, rules, s.current === 1 ? { type: 'resign' } : { type: 'endTurn' });
    }
    expect(order).toEqual([0, 1, 2, 3, 4, 0, 2, 3]);
    for (const seat of [2, 3, 4]) {
      while (s.current !== seat) applyAction(s, rules, { type: 'endTurn' });
      applyAction(s, rules, { type: 'resign' });
    }
    expect(s.players.filter((p) => !p.defeated).map((p) => p.index)).toEqual([0]);
    expect(s.winnerTeam).toBe(0);
  });
});
