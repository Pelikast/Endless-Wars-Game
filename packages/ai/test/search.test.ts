import { describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset } from '@awm/engine';
import { dsNextAction } from '../src/ds/turn.js';
import type { AiBehaviour } from '../src/ds/context.js';
import { searchAction, type Policy, type Search } from '../src/search.js';
import { map } from './maps.js';

const FIELD = map(
  ['. . . F C- . . . . .', '. H0 b0 . = . M . C- .', '. C0 . . = . . F . .', 'F . . M = = = = . F', '. . F . . . . = . .', '. . C- . F . . = C1 .', '. C- . . M . . b1 H1 .'],
  [['infantry', 0, 3, 2], ['tank', 0, 0, 2], ['artillery', 0, 1, 3], ['infantry', 1, 6, 5], ['tank', 1, 9, 5], ['artillery', 1, 8, 4]],
);
const rules = resolveRuleset(FIELD.rules, GAME_RULES);
const WIDE: Search = { alternatives: ['general', 'strike', 'defense'], others: 3 };
const ds = (b: AiBehaviour): Policy => (s, r, game) => dsNextAction(s, r, b, game === undefined ? {} : { game });

describe('the upper levels search', () => {
  it('keeps the level\'s own purchases and end of turn', () => {
    const s = createGame(FIELD, rules, 1);
    for (const u of s.units) if (u.owner === 0) u.done = true;
    expect(searchAction(s, rules, WIDE, ds('assault'), ds('general'))).toEqual(dsNextAction(s, rules, 'assault'));
  });

  it('plays legal moves, the same ones in the same game, and leaves the game generator alone', () => {
    const play = () => {
      const s = createGame(FIELD, rules, 4);
      const log: string[] = [];
      for (let n = 0; n < 40 && s.winnerTeam === null; n++) {
        const rng = [...s.rng];
        const a = s.current === 0 ? searchAction(s, rules, WIDE, ds('assault'), ds('general')) : dsNextAction(s, rules);
        expect(s.rng).toEqual(rng);
        log.push(JSON.stringify(a));
        applyAction(s, rules, a);
      }
      return log;
    };
    expect(play()).toEqual(play());
  });
});
