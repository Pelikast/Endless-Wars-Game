import { describe, expect, it } from 'vitest';
import { GAME_RULES, mapIssues, MapFileError, MAX_PLAYERS, parseMapFile, resolveRuleset, type MapDef } from '../src/index.js';

/** 8x8 plains, an HQ each, an infantry each; `extra` adds or replaces fields of the file. */
function file(extra: Record<string, unknown> = {}): string {
  const tiles: MapDef['tiles'] = Array.from({ length: 64 }, () => ({ terrain: 'plain' }));
  tiles[0] = { terrain: 'hq', owner: 0 };
  tiles[63] = { terrain: 'hq', owner: 1 };
  return JSON.stringify({
    formatVersion: 1,
    name: 't',
    width: 8,
    height: 8,
    tiles,
    units: [
      { type: 'infantry', owner: 0, x: 1, y: 1 },
      { type: 'infantry', owner: 1, x: 6, y: 6 },
    ],
    players: [{ army: 'orangeStar' }, { army: 'blueMoon' }],
    rules: { base: 'awds' },
    ...extra,
  });
}

const objectivesOf = (objectives: unknown[]) => parseMapFile(file({ objectives })).objectives;
const rules = resolveRuleset({ base: 'awds' }, GAME_RULES);

describe('map file objectives', () => {
  it('keeps every well-formed objective with its own fields only', () => {
    const good = [
      { type: 'destroyStructures', player: 0, kind: 'minicannon', count: 2 },
      { type: 'destroyStructures', player: 0 },
      { type: 'destroySeams', player: 1 },
      { type: 'capture', player: 0, tiles: [{ x: 7, y: 7 }] },
      { type: 'reach', player: 0, x: 3, y: 4 },
      { type: 'day', player: 1, day: 10, turn: 0 },
      { type: 'protectUnit', player: 0, unit: 0 },
      { type: 'eliminateType', player: 1, target: 0, unit: 'infantry' },
    ];
    expect(objectivesOf(good.map((o) => ({ ...o, junk: 'x' })))).toEqual(good);
  });

  it('keeps a capture with no tile yet, which the editor saves and mapIssues reports', () => {
    const m = parseMapFile(file({ objectives: [{ type: 'capture', player: 0, tiles: [] }] }));
    expect(m.objectives).toEqual([{ type: 'capture', player: 0, tiles: [] }]);
    expect(mapIssues(m, rules)).toContainEqual({ code: 'objective', blocking: true, player: 0 });
  });

  it('leaves out each malformed objective (a capture without tiles used to make mapIssues throw)', () => {
    const malformed: unknown[] = [
      null,
      'capture',
      { type: 'capture', player: 0 },
      { type: 'capture', player: 0, tiles: 'a1' },
      { type: 'capture', player: 0, tiles: [{ x: 8, y: 0 }] },
      { type: 'capture', player: 0, tiles: [{ x: 1, y: 1 }, null] },
      { type: 'capture', player: 2, tiles: [{ x: 1, y: 1 }] },
      { type: 'reach', player: 0, x: 3 },
      { type: 'reach', player: 0, x: -1, y: 2 },
      { type: 'day', player: 0 },
      { type: 'day', player: 0, day: 0 },
      { type: 'day', player: 0, day: 5, turn: 4 },
      { type: 'protectUnit', player: 0 },
      { type: 'protectUnit', player: 0, unit: 1.5 },
      { type: 'eliminateType', player: 0, target: 3, unit: 'infantry' },
      { type: 'eliminateType', player: 0, target: 1, unit: 'dragon' },
      { type: 'destroyStructures', player: 0, kind: 'castle' },
      { type: 'destroyStructures', player: 0, count: 0 },
      { type: 'conquer', player: 0 },
      { player: 0 },
    ];
    for (const o of malformed) expect(objectivesOf([o]), JSON.stringify(o)).toEqual([]);
    const m = parseMapFile(file({ objectives: [{ type: 'capture', player: 0 }] }));
    expect(() => mapIssues(m, rules)).not.toThrow();
  });

  it('leaves a protected unit that is not on the map to mapIssues', () => {
    const m = parseMapFile(file({ objectives: [{ type: 'protectUnit', player: 0, unit: 5 }] }));
    expect(m.objectives).toEqual([{ type: 'protectUnit', player: 0, unit: 5 }]);
    expect(mapIssues(m, rules).some((i) => i.code === 'objective' && i.blocking)).toBe(true);
  });
});

describe('map file structure targets', () => {
  const volcano = (targets: unknown) => parseMapFile(file({ structures: [{ type: 'volcano', x: 3, y: 3, targets }] })).structures?.[0];

  it('keeps tile lists on the map, empty ones included (the DS volcano rests on its first day)', () => {
    expect(volcano([[], [[0, 0], [7, 7]]])?.targets).toEqual([[], [[0, 0], [7, 7]]]);
  });

  it('leaves out malformed targets, keeping the structure', () => {
    const malformed: unknown[] = [
      'all',
      [[[8, 0]]],
      [[[0, -1]]],
      [[[1.5, 2]]],
      [[[1, 2, 3]]],
      [[{ x: 1, y: 2 }]],
      [[[1, 2]], 'x'],
      Array.from({ length: 17 }, () => []),
      [Array.from({ length: 65 }, () => [1, 1])],
    ];
    for (const t of malformed) {
      const st = volcano(t);
      expect(st, JSON.stringify(t)).toEqual({ type: 'volcano', x: 3, y: 3 });
    }
  });
});

describe('map file scripted turns', () => {
  const turnsOf = (scriptedTurns: unknown) => parseMapFile(file({ scriptedTurns })).scriptedTurns;

  it('keeps well-formed turns field by field', () => {
    const turns = [{ player: 1, day: 2, orders: [{ x: 6, y: 6, path: [[5, 6], [4, 6]], fire: true, extra: 1 }] }];
    expect(turnsOf(turns)).toEqual([{ player: 1, day: 2, orders: [{ x: 6, y: 6, path: [[5, 6], [4, 6]], fire: true }] }]);
  });

  it('leaves out a turn with a bad order, and the field when nothing is left', () => {
    expect(turnsOf([{ player: 1, day: 1, orders: [{ x: 6, y: 6, path: [[9, 6]] }] }])).toBeUndefined();
    expect(turnsOf([{ player: 2, day: 1, orders: [] }, { player: 1, day: 0, orders: [] }, 'x'])).toBeUndefined();
    expect(turnsOf({})).toBeUndefined();
  });
});

describe('map file players', () => {
  const armies = ['orangeStar', 'blueMoon', 'greenEarth', 'yellowComet', 'blackHole', 'orangeStar'];
  const withPlayersList = (n: number) => armies.slice(0, n).map((army) => ({ army }));
  const withPlayers = (n: number) => file({ players: withPlayersList(n) });

  it('accepts two to five armies, Black Hole among them, and refuses one or six', () => {
    expect(parseMapFile(withPlayers(2)).players).toHaveLength(2);
    expect(parseMapFile(withPlayers(5)).players.map((p) => p.army)).toEqual(armies.slice(0, 5));
    expect(MAX_PLAYERS).toBe(5);
    expect(() => parseMapFile(withPlayers(6))).toThrow(MapFileError);
    expect(() => parseMapFile(withPlayers(1))).toThrow(MapFileError);
  });

  it('lets a property belong to the fifth army and refuses an owner beyond it', () => {
    const tiles = (owner: number) => Array.from({ length: 64 }, (_, i) => (i === 0 ? { terrain: 'hq', owner } : { terrain: 'plain' }));
    expect(parseMapFile(file({ players: withPlayersList(5), tiles: tiles(4) })).tiles[0]).toEqual({ terrain: 'hq', owner: 4 });
    expect(() => parseMapFile(file({ players: withPlayersList(5), tiles: tiles(5) }))).toThrow(MapFileError);
  });
});
