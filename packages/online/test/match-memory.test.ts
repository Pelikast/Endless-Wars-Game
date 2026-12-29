import { describe, expect, it } from 'vitest';
import { createGame, GAME_RULES, resolveRuleset, type Action, type MapDef } from '@awm/engine';
import { stepsFor, viewFor } from '../src/index.js';

/** The AW1 computer's memory and unit slots (engine gbaai.ts, slots.ts) are its own side's: no rival seat is told of them. */

const map: MapDef = {
  formatVersion: 1,
  name: 'memory',
  width: 6,
  height: 1,
  tiles: Array.from({ length: 6 }, () => ({ terrain: 'plain' as const })),
  units: [
    { type: 'infantry', owner: 0, x: 0, y: 0 },
    { type: 'infantry', owner: 1, x: 2, y: 0 },
  ],
  players: [{ army: 'orangeStar', ai: true }, { army: 'blueMoon' }],
  rules: { base: 'aw1' },
  fog: true,
};

function game() {
  const rules = resolveRuleset(map.rules, GAME_RULES);
  const s = createGame(map, rules, 1);
  s.units[0]!.aiRide = 2;
  s.players[0]!.gbaAiMemory = { at: 3, foot: [1] };
  s.players[0]!.gbaDeadRides = [{ id: 9, slot: 4, x: 5, y: 0, ride: 1 }];
  return { s, rules };
}

describe('the computer’s memory in an online battle', () => {
  it('is withheld from a rival’s view, with the unit’s slot', () => {
    const { s, rules } = game();
    const view = viewFor(s, rules, 1);
    expect(view.units.find((u) => u.owner === 0)).toBeDefined();
    expect(view.units.find((u) => u.owner === 0)).not.toHaveProperty('slot');
    expect(view.units.find((u) => u.owner === 0)).not.toHaveProperty('aiRide');
    expect(view.players[0]).not.toHaveProperty('gbaAiMemory');
    expect(view.players[0]).not.toHaveProperty('gbaDeadRides');
    expect(viewFor(s, rules, 0).players[0]!.gbaAiMemory).toEqual(s.players[0]!.gbaAiMemory);
  });

  it('never travels with a step’s order', () => {
    const { s, rules } = game();
    const action: Action = { type: 'endTurn', memo: { at: 19 } };
    for (const step of stepsFor({ before: s, after: s, seq: 1, actor: 0, action, events: [] }, rules)) expect(step.action).toEqual({ type: 'endTurn' });
  });
});
