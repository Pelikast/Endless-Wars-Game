import { describe, expect, it } from 'vitest';
import { actingVision, applyAction, createGame, GAME_RULES, resolveRuleset, tileIndex, visibleTiles, type GameId, type MapDef, type TerrainId, type UnitTypeId } from '../src/index.js';

const W = 7;

/** A fog map of one row of plains (or the given terrains), an army of the computer to move first unless `ai` says otherwise. */
function game(base: GameId, units: [UnitTypeId, number, number][], { ai = true, terrain = {} as Record<number, TerrainId>, players = [] as MapDef['players'], fog = true } = {}) {
  const map: MapDef = {
    formatVersion: 1,
    name: 'fog',
    width: W,
    height: 1,
    tiles: Array.from({ length: W }, (_, x) => ({ terrain: terrain[x] ?? 'plain' })),
    units: units.map(([type, owner, x]) => ({ type, owner, x, y: 0 })),
    players: players.length ? players : [{ army: 'orangeStar', ai }, { army: 'blueMoon' }],
    rules: { base },
    fog,
  };
  const rules = resolveRuleset(map.rules, GAME_RULES);
  return { s: createGame(map, rules, 1), rules };
}

/** Player 0's unit 1 fires on the unit at (x, 0); the refusal, or null. */
function fire(g: ReturnType<typeof game>, x: number): string | null {
  try {
    applyAction(g.s, g.rules, { type: 'move', unit: 1, path: [], then: { type: 'attack', x, y: 0 } });
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

// An Artillery fires 2-3 tiles away and sees only 1: its target is out of its own sight.
const units: [UnitTypeId, number, number][] = [['artillery', 0, 0], ['infantry', 1, 3]];

describe("the GBA computer's vision in fog (AW1 0x0801DF08, AW2 0x08020754)", () => {
  it.each(['aw1', 'aw2'] as const)('%s: a computer army attacks a unit on a plain its units do not see', (base) => {
    const g = game(base, units);
    expect(actingVision(g.s, g.rules, 0)[tileIndex(g.s, 3, 0)]).toBe(1);
    expect(fire(g, 3)).toBeNull();
  });

  it.each(['wood', 'reef'] as const)('a unit hidden in a %s two tiles away stays unseen', (cover) => {
    const g = game('aw2', [['artillery', 0, 0], [cover === 'wood' ? 'infantry' : 'cruiser', 1, 2]], { terrain: { 2: cover } });
    expect(actingVision(g.s, g.rules, 0)[2]).toBe(0);
    expect(fire(g, 2)).toBe('no enemy there');
  });

  it('a wood or reef under an air unit is lit, so the air unit can be fired on', () => {
    const g = game('aw2', [['missiles', 0, 0], ['bCopter', 1, 4]], { terrain: { 4: 'wood', 5: 'wood' } });
    const vis = actingVision(g.s, g.rules, 0);
    expect([vis[4], vis[5]]).toEqual([1, 0]);
    expect(fire(g, 4)).toBeNull();
  });

  it('a human army keeps its own sight', () => {
    const g = game('aw2', units, { ai: false });
    expect(actingVision(g.s, g.rules, 0)).toEqual(visibleTiles(g.s, g.rules, g.s.players[0]!.team));
    expect(fire(g, 3)).toBe('no enemy there');
  });

  it('Dual Strike is unchanged', () => {
    const g = game('awds', units);
    expect(actingVision(g.s, g.rules, 0)).toEqual(visibleTiles(g.s, g.rules, g.s.players[0]!.team));
    expect(fire(g, 3)).toBe('no enemy there');
  });

  it('without fog the rule changes nothing', () => {
    const g = game('aw2', units, { fog: false });
    expect(actingVision(g.s, g.rules, 0).every((v) => v === 1)).toBe(true);
  });

  it("lights nothing for the computer's human ally", () => {
    const players = [{ army: 'orangeStar', team: 1, ai: true }, { army: 'greenEarth', team: 1 }, { army: 'blueMoon', team: 2 }];
    const g = game('aw2', units.map(([type, owner, x]) => [type, owner * 2, x]), { players });
    // The ally's turn: it sees only what the team's units see.
    applyAction(g.s, g.rules, { type: 'endTurn' });
    expect(g.s.current).toBe(1);
    expect(actingVision(g.s, g.rules, 1)).toEqual(visibleTiles(g.s, g.rules, 1));
    expect(visibleTiles(g.s, g.rules, 1)[3]).toBe(0);
  });
});
