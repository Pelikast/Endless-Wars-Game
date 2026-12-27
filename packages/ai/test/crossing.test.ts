import { beforeAll, describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset, unitById, type Action, type GameState, type MapDef, type Ruleset, type Unit, type UnitTypeId } from '@awm/engine';
import { openOperation } from '../src/crossing/operation.js';
import { crossingOrder } from '../src/crossing/player.js';
import { crossingPurchase } from '../src/crossing/purchase.js';
import { nextAiAction, type AiLevel } from '../src/index.js';
import { LEVELS } from '../src/levels.js';
import { map } from './maps.js';

/** Two islands four tiles of sea apart: army 0 on the left with a port, army 1 on the right. */
const ISLANDS = [
  'H0 . . P0 ~ ~ ~ ~ . . H1',
  'b0 . . s ~ ~ ~ ~ s . b1',
  '. . . . ~ ~ ~ ~ . . .',
];
/** The same with a road across. */
const JOINED = [ISLANDS[0]!, ISLANDS[1]!, '. . . . = = = = . . .'];

function game(rows: string[], units: [UnitTypeId, number, number, number][], extra: Partial<MapDef> = {}): { s: GameState; rules: Ruleset } {
  const m = map(rows, units, { rules: { base: 'aw2' }, ...extra });
  const rules = resolveRuleset(m.rules, GAME_RULES);
  return { s: createGame(m, rules, 1), rules };
}

/** Plays army 0's turn and returns its actions. */
function turn(s: GameState, rules: Ruleset, level: AiLevel = 'hard'): Action[] {
  const out: Action[] = [];
  while (s.current === 0 && s.winnerTeam === null && out.length < 40) {
    const a = nextAiAction(s, rules, level);
    out.push(a);
    applyAction(s, rules, a);
  }
  return out;
}

// No level plans crossings yet (docs/research/crossing.md): these tests switch Hard's on.
beforeAll(() => {
  LEVELS.hard.options = { ...LEVELS.hard.options, crossing: true };
});

const operation = ({ s, rules }: { s: GameState; rules: Ruleset }) => openOperation(s, rules)!;

describe('the need for a crossing', () => {
  it('sees an enemy out of reach by land', () => {
    const { s, rules } = game(ISLANDS, []);
    expect(openOperation(s, rules)).not.toBeNull();
  });

  it('plans nothing where the armies meet by land', () => {
    const { s, rules } = game(JOINED, [['infantry', 0, 1, 1]]);
    expect(openOperation(s, rules)).toBeNull();
    expect(crossingOrder(s, rules)).toBeNull();
  });

  it('still crosses once a base is taken on the far shore', () => {
    const rows = [ISLANDS[0]!, 'b0 . . s ~ ~ ~ ~ s . b0', ISLANDS[2]!];
    const { s, rules } = game(rows, []);
    expect(openOperation(s, rules)).not.toBeNull();
  });
});

describe('purchases', () => {
  it('buys a Lander at its port', () => {
    const g = game(ISLANDS, [['infantry', 0, 1, 1]], { startingFunds: 15000 });
    expect(crossingPurchase(operation(g))).toEqual({ type: 'build', x: 3, y: 0, unitType: 'lander' });
  });

  it('gives up where the enemy shore cannot be landed on', () => {
    const cliffs = [ISLANDS[0]!, 'b0 . . s ~ ~ ~ ~ . . b1', ISLANDS[2]!];
    const g = game(cliffs, [['infantry', 0, 1, 1]], { startingFunds: 15000 });
    expect(crossingPurchase(operation(g))).toBeNull();
  });
});

describe('the crossing', () => {
  it('boards the soldier on the Lander waiting for it', () => {
    const { s, rules } = game(ISLANDS, [['lander', 0, 3, 1], ['infantry', 0, 1, 1]], { startingFunds: 0 });
    turn(s, rules);
    expect(s.units.find((u) => u.type === 'lander')!.cargo.length).toBe(1);
  });

  it('sails, lands its cargo on the far shore and comes back for more', () => {
    const { s, rules } = game(ISLANDS, [['lander', 0, 4, 1], ['infantry', 0, 0, 2]], { startingFunds: 0 });
    const [boat, soldier] = s.units as [Unit, Unit];
    Object.assign(soldier, { carriedBy: boat.id, x: boat.x, y: boat.y });
    boat.cargo = [soldier.id];
    expect(turn(s, rules).some((a) => a.type === 'move' && a.then.type === 'unload')).toBe(true);
    expect(unitById(s, soldier.id)?.x).toBeGreaterThanOrEqual(8);
    applyAction(s, rules, { type: 'endTurn' });
    const landedAt = boat.x;
    s.units.push({ ...structuredClone(soldier), id: 99, x: 1, y: 1, carriedBy: null, done: false });
    turn(s, rules);
    expect(unitById(s, boat.id)?.x).toBeLessThan(landedAt);
  });

  it('decides the same from a serialised state', () => {
    const { s, rules } = game(ISLANDS, [['infantry', 0, 1, 1], ['infantry', 1, 9, 1]], { startingFunds: 16000 });
    for (let n = 0; n < 40 && s.winnerTeam === null; n++) {
      const a = nextAiAction(s, rules, 'hard');
      expect(nextAiAction(JSON.parse(JSON.stringify(s)) as GameState, rules, 'hard')).toEqual(a);
      applyAction(s, rules, a);
    }
  });

  it('takes the far shore from an army with nothing left to spend', () => {
    const { s, rules } = game(ISLANDS, [['lander', 0, 3, 1], ['infantry', 0, 1, 1]], { startingFunds: 0, fundsPerProperty: 0 });
    while (s.winnerTeam === null && s.day <= 30) applyAction(s, rules, nextAiAction(s, rules, s.current === 0 ? 'hard' : 'normal'));
    expect(s.winnerTeam).toBe(s.players[0]!.team);
  });
});
