import { describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset, type MapDef } from '@awm/engine';
import { dsNextAction } from '../../src/ds/turn.js';
import { map } from '../maps.js';
import river from '../../../../apps/web/src/maps/river.json';

const FIELD = map(
  ['. . . F C- . . . . .', '. H0 b0 . = . M . C- .', '. C0 . . = . . F . .', 'F . . M = = = = . F', '. . F . . . . = . .', '. . C- . F . . = C1 .', '. C- . . M . . b1 H1 .'],
  [['infantry', 0, 3, 2], ['tank', 0, 0, 2], ['artillery', 0, 1, 3], ['infantry', 1, 6, 5], ['tank', 1, 9, 5], ['apc', 1, 8, 4]],
);

function play(seed: number, actions: number) {
  const rules = resolveRuleset(FIELD.rules, GAME_RULES);
  const s = createGame(FIELD, rules, seed);
  const log: string[] = [];
  for (let n = 0; n < actions && s.winnerTeam === null; n++) {
    const a = dsNextAction(s, rules);
    log.push(JSON.stringify(a));
    applyAction(s, rules, a); // throws on an illegal action
  }
  return { s, log };
}

describe('Dual Strike AI turn', () => {
  it('plays a whole game of legal actions: captures, attacks, deployments', () => {
    const { s, log } = play(1, 1500);
    expect(s.day).toBeGreaterThan(3);
    for (const kind of ['"capture"', '"attack"', '"build"']) expect(log.some((l) => l.includes(kind))).toBe(true);
  });

  it('makes the same moves in the same game', () => {
    expect(play(3, 300).log).toEqual(play(3, 300).log);
  });

  it('draws its own numbers: another game plays other moves, the game generator stays put', () => {
    const openings = new Set(Array.from({ length: 8 }, (_, i) => play(i + 1, 12).log.join()));
    expect(openings.size).toBeGreaterThan(1);
    const rules = resolveRuleset(FIELD.rules, GAME_RULES);
    const s = createGame(FIELD, rules, 5);
    const rng = [...s.rng];
    dsNextAction(s, rules);
    expect(s.rng).toEqual(rng);
  });

  it('plays a capture under way before anything else', () => {
    const rules = resolveRuleset(FIELD.rules, GAME_RULES);
    const s = createGame(FIELD, rules, 1);
    const inf = s.units[0]!;
    inf.x = 4;
    inf.y = 0;
    inf.capture = 10;
    expect(dsNextAction(s, rules)).toMatchObject({ unit: inf.id, then: { type: 'capture' } });
  });

  it('waits instead of dropping cargo onto a unit fog hides (the engine refuses the drop)', () => {
    // River in fog, General against Defense: on day 13 a T-Copter meant to drop its soldier on a hidden enemy.
    const m = { ...(river as unknown as MapDef) };
    m.players = m.players.map((p) => ({ ...p, co: 'awds:andy', ai: true }));
    const rules = resolveRuleset(m.rules, GAME_RULES);
    const s = createGame(m, rules, 1);
    for (let n = 0; n < 3000 && s.winnerTeam === null && s.day <= 14; n++) applyAction(s, rules, dsNextAction(s, rules, s.current === 0 ? 'general' : 'defense'));
    expect(s.day > 14 || s.winnerTeam !== null).toBe(true);
  });
});
