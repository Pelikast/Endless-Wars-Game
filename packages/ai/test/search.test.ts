import { describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, playerAt, resolveRuleset } from '@awm/engine';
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

  it('leaves out the memory of a look-ahead that set other units aside (AW1: their phase would be passed for good)', () => {
    const field = map(['. . . .', 'H0 . . H1'], [['infantry', 0, 0, 0], ['tank', 0, 1, 0], ['infantry', 1, 2, 0]], { rules: { base: 'aw1' } });
    const aw1 = resolveRuleset(field.rules, GAME_RULES);
    const s = createGame(field, aw1, 1);
    const [foot, tank] = s.units;
    // The first unit waits; the tank attacks only from a turn that does not remember it, as the look-ahead's does not.
    const own: Policy = (g) => {
      const at = (id: number) => g.units.find((u) => u.id === id);
      if (g.current !== 0) return { type: 'endTurn' };
      if (!at(foot!.id)?.done) return { type: 'move', unit: foot!.id, path: [], then: { type: 'wait' }, memo: { at: 1 } };
      if (!playerAt(g, 0).gbaAiMemory && !at(tank!.id)?.done) return { type: 'move', unit: tank!.id, path: [], then: { type: 'attack', x: 2, y: 0 }, memo: { at: 9 } };
      return { type: 'endTurn' };
    };
    const played = searchAction(s, aw1, { alternatives: [], others: 1 }, own, own);
    expect(played).toEqual({ type: 'move', unit: tank!.id, path: [], then: { type: 'attack', x: 2, y: 0 } });
  });
});
