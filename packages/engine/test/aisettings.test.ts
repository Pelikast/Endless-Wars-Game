import { describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, MapFileError, parseMapFile, resolveRuleset, type MapDef } from '../src/index.js';

/** A 5x5 map whose units carry Dual Strike's computer-player settings. */
function map(extra: Partial<MapDef> = {}): MapDef {
  const w = 5;
  const tiles: MapDef['tiles'] = Array.from({ length: w * w }, () => ({ terrain: 'plain' }));
  tiles[0] = { terrain: 'hq', owner: 0 };
  tiles[w * w - 1] = { terrain: 'hq', owner: 1 };
  return {
    formatVersion: 1,
    name: 'orders',
    width: w,
    height: w,
    tiles,
    units: [
      { type: 'infantry', owner: 0, x: 1, y: 1 },
      { type: 'tank', owner: 1, x: 3, y: 3, aiOrder: 9, aiTarget: { x: 2, y: 4 }, aiRoamsFar: true },
      { type: 'apc', owner: 1, x: 4, y: 3, aiOrder: 7, cargo: [{ type: 'infantry', aiOrder: 0, aiRoamsFar: false }] },
    ],
    players: [{ army: 'orangeStar' }, { army: 'blackHole' }],
    rules: { base: 'awds' },
    ...extra,
  };
}

const file = (m: unknown) => JSON.stringify(m);

describe('computer-player settings of a map (Map_PlacePredeployedUnits)', () => {
  it('reads orders, targets, the search flag and the profile set', () => {
    const m = parseMapFile(file(map({ aiProfileSet: 23 })));
    expect(m.aiProfileSet).toBe(23);
    expect(m.units[1]).toEqual({ type: 'tank', owner: 1, x: 3, y: 3, aiOrder: 9, aiTarget: { x: 2, y: 4 }, aiRoamsFar: true });
    expect(m.units[2]!.aiOrder).toBe(7);
    expect(m.units[2]!.cargo).toEqual([{ type: 'infantry', aiOrder: 0, aiRoamsFar: false }]);
    expect(m.units[0]).toEqual({ type: 'infantry', owner: 0, x: 1, y: 1 });
  });

  it('keeps a target only for orders 8-10', () => {
    const raw = map();
    raw.units[1] = { ...raw.units[1]!, aiOrder: 3 };
    expect(parseMapFile(file(raw)).units[1]!.aiTarget).toBeUndefined();
  });

  it('refuses malformed settings', () => {
    const bad = (u: Record<string, unknown>) => {
      const raw = map();
      raw.units[1] = { ...raw.units[1]!, ...u } as MapDef['units'][number];
      return () => parseMapFile(file(raw));
    };
    expect(bad({ aiOrder: 11 })).toThrow(MapFileError);
    expect(bad({ aiOrder: -1 })).toThrow(MapFileError);
    expect(bad({ aiOrder: 2.5 })).toThrow(MapFileError);
    expect(bad({ aiOrder: '7' })).toThrow(MapFileError);
    expect(bad({ aiTarget: { x: 5, y: 0 } })).toThrow(MapFileError);
    expect(bad({ aiTarget: 'here' })).toThrow(MapFileError);
    expect(bad({ aiRoamsFar: 1 })).toThrow(MapFileError);
  });

  it('reads whether the computer spares the pipe seams (DS MapHeader.unk_42 bit 0), on the game state too', () => {
    const m = parseMapFile(file(map({ aiSparesSeams: true })));
    expect(m.aiSparesSeams).toBe(true);
    expect(parseMapFile(file({ ...map(), aiSparesSeams: 1 })).aiSparesSeams).toBeUndefined();
    expect(createGame(m, resolveRuleset(m.rules, GAME_RULES), 1).aiSparesSeams).toBe(true);
  });

  it('drops a profile set out of range', () => {
    expect(parseMapFile(file(map({ aiProfileSet: 42 }))).aiProfileSet).toBeUndefined();
    expect(parseMapFile(file(map({ aiProfileSet: 0 }))).aiProfileSet).toBe(0);
  });

  it('puts them on the game units, which keep them through the turns', () => {
    const rules = resolveRuleset(map().rules, GAME_RULES);
    const s = createGame(parseMapFile(file(map({ aiProfileSet: 5 }))), rules, 1);
    expect(s.aiProfileSet).toBe(5);
    const tank = s.units.find((u) => u.type === 'tank')!;
    expect([tank.aiOrder, tank.aiTarget, tank.aiRoamsFar]).toEqual([9, { x: 2, y: 4 }, true]);
    const cargo = s.units.find((u) => u.carriedBy !== null)!;
    expect([cargo.aiOrder, cargo.aiRoamsFar]).toEqual([0, false]);
    const plain = s.units.find((u) => u.owner === 0)!;
    expect('aiOrder' in plain || 'aiTarget' in plain || 'aiRoamsFar' in plain).toBe(false);
    applyAction(s, rules, { type: 'endTurn' });
    const again = JSON.parse(JSON.stringify(s)) as typeof s;
    expect(again.units.find((u) => u.type === 'tank')!.aiTarget).toEqual({ x: 2, y: 4 });
  });

  it('leaves a map without settings as it was', () => {
    const rules = resolveRuleset(map().rules, GAME_RULES);
    const plain = map();
    plain.units = plain.units.map(({ type, owner, x, y }) => ({ type, owner, x, y }));
    const s = createGame(plain, rules, 1);
    expect('aiProfileSet' in s).toBe(false);
    expect(s.units.every((u) => !('aiOrder' in u))).toBe(true);
  });
});
