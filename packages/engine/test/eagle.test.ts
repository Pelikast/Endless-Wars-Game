import { describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset, type GameId, type MapDef } from '../src/index.js';
import { makeMap } from './helpers.js';

/** Eagle's army, all its units already played, once `which` has been called with a full meter: who may act again. */
function rested(base: GameId, which: 'power' | 'superPower'): Record<string, boolean> {
  const map: MapDef = makeMap(['plain', 'plain', 'plain', 'plain', 'plain', ['hq', 0], ['hq', 1]], {
    rules: { base },
    players: [{ army: 'os', co: `${base}:eagle` }, { army: 'bm', co: `${base}:andy` }],
    units: [
      { type: 'tank', owner: 0, x: 0, y: 0 },
      { type: 'infantry', owner: 0, x: 1, y: 0 },
      { type: 'fighter', owner: 0, x: 2, y: 0 },
      { type: 'mech', owner: 0, x: 3, y: 0 },
      { type: 'tank', owner: 1, x: 4, y: 0 },
    ],
  });
  const rules = resolveRuleset({ base }, GAME_RULES);
  const s = createGame(map, rules, 1);
  s.players[0]!.charge = 1e9;
  const own = s.units.filter((u) => u.owner === 0);
  for (const u of own) u.done = true;
  applyAction(s, rules, { type: 'power', which });
  return Object.fromEntries(own.map((u) => [u.type, !u.done]));
}

describe("Eagle's powers", () => {
  // Dual Strike's data filters them by `UnitHighlightNonFootUnits`: every unit but the foot soldiers.
  it.each([['aw1', 'power'], ['aw2', 'superPower'], ['awds', 'power'], ['awds', 'superPower']] as const)('%s, %s: every unit but the foot soldiers acts again', (base, which) => {
    expect(rested(base, which)).toEqual({ tank: true, infantry: false, fighter: true, mech: false });
  });
});
