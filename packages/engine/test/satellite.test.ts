import { describe, expect, it } from 'vitest';
import { applyAction, createGame, dueDialogues, GAME_RULES, parseMapFile, resolveRuleset, tileAt, unitById, type MapDef, type MapUnitPlacement } from '../src/index.js';

/** A 9x9 Dual Strike map: Orange Star (0) against Black Hole (1), whose satellite has 2 HP; silos at (2,2) and (6,6). */
function setup(units?: MapUnitPlacement[], satellite: MapDef['satellite'] | null = { owner: 1, hp: 2, charge: 600 }) {
  const w = 9;
  const h = 9;
  const tiles: MapDef['tiles'] = Array.from({ length: w * h }, () => ({ terrain: 'plain' }));
  tiles[0] = { terrain: 'hq', owner: 0 };
  tiles[w * h - 1] = { terrain: 'hq', owner: 1 };
  tiles[2 * w + 2] = { terrain: 'silo' };
  tiles[6 * w + 6] = { terrain: 'silo' };
  const map: MapDef = {
    formatVersion: 1,
    name: 'test',
    width: w,
    height: h,
    tiles,
    units: units ?? [
      { type: 'infantry', owner: 0, x: 2, y: 1 },
      { type: 'infantry', owner: 1, x: 6, y: 5 },
    ],
    players: [{ army: 'orangeStar' }, { army: 'blackHole' }],
    rules: { base: 'awds' },
    objectives: [{ type: 'timeLimit', player: 1, timed: 0, seconds: 3000 }],
    ...(satellite ? { satellite } : {}),
  };
  const rules = resolveRuleset(map.rules, GAME_RULES);
  return { s: createGame(map, rules, 3), rules, map };
}

const launchFrom = (g: ReturnType<typeof setup>, unit: number, to: [number, number]) =>
  applyAction(g.s, g.rules, { type: 'move', unit, path: [to], then: { type: 'launch', x: 0, y: 8 } });

describe('battle satellite (Dual Strike\'s Black Onyx)', () => {
  it('a missile of another team flies to the satellite: one HP off, no blast on the map, the silo spent', () => {
    const g = setup([
      { type: 'infantry', owner: 0, x: 2, y: 1 },
      { type: 'infantry', owner: 1, x: 0, y: 7 },
    ]);
    expect(g.s.satellite).toEqual({ owner: 1, hp: 2, maxHp: 2, charge: 600, shots: 0 });
    const events = launchFrom(g, 1, [2, 2]);
    expect(events).toContainEqual({ type: 'satellite', what: 'hit', player: 0 });
    expect(g.s.satellite?.hp).toBe(1);
    expect(tileAt(g.s, 2, 2).terrain).toBe('siloUsed');
    // The target tile given (0, 8) is not hit.
    expect(unitById(g.s, 2)?.hp).toBe(100);
    expect(g.s.timeLimitCleared).toBeUndefined();
  });

  it('its fall clears the time limit (op 91): the clock can no longer end the game', () => {
    const g = setup(undefined, { owner: 1, hp: 1, charge: 600 });
    const events = launchFrom(g, 1, [2, 2]);
    expect(events).toContainEqual({ type: 'satellite', what: 'down', player: 0 });
    expect(g.s.satellite?.hp).toBe(0);
    expect(g.s.timeLimitCleared).toBe(true);
    expect(() => applyAction(g.s, g.rules, { type: 'timeUp' })).toThrow(/cleared/);
    expect(() => applyAction(g.s, g.rules, { type: 'laser' })).toThrow(/no satellite/);
  });

  it('a missile launched once it has fallen is spent for nothing', () => {
    const g = setup([
      { type: 'infantry', owner: 0, x: 2, y: 1 },
      { type: 'infantry', owner: 0, x: 6, y: 7 },
      { type: 'infantry', owner: 1, x: 8, y: 0 },
    ], { owner: 1, hp: 1, charge: 600 });
    launchFrom(g, 1, [2, 2]);
    const events = launchFrom(g, 2, [6, 6]);
    expect(events.some((e) => e.type === 'satellite')).toBe(false);
    expect(g.s.satellite?.hp).toBe(0);
    expect(tileAt(g.s, 6, 6).terrain).toBe('siloUsed');
  });

  it('a silo launched by the satellite\'s own team gives that team the game (event 50)', () => {
    const g = setup();
    applyAction(g.s, g.rules, { type: 'endTurn' });
    const events = launchFrom(g, 2, [6, 6]);
    expect(events).toContainEqual({ type: 'satellite', what: 'seized', player: 1 });
    expect(g.s.winnerTeam).toBe(g.s.players[1]!.team);
    expect(g.s.satellite?.hp).toBe(2);
  });

  it('the laser strikes 8 HP around the enemy group the owner\'s aim picks, on the other teams\' turns only', () => {
    const g = setup([
      { type: 'tank', owner: 0, x: 4, y: 4 },
      { type: 'tank', owner: 0, x: 4, y: 5 },
      { type: 'infantry', owner: 0, x: 0, y: 1 },
      { type: 'infantry', owner: 1, x: 8, y: 7 },
    ]);
    const events = applyAction(g.s, g.rules, { type: 'laser' });
    const laser = events.find((e) => e.type === 'laser');
    expect(laser?.type === 'laser' && laser.at && Math.abs(laser.at.x - 4) + Math.abs(laser.at.y - 4.5) <= 2.5).toBe(true);
    expect(unitById(g.s, 1)?.hp).toBe(20);
    expect(unitById(g.s, 2)?.hp).toBe(20);
    expect(unitById(g.s, 4)?.hp).toBe(100);
    expect(g.s.satellite?.shots).toBe(1);
    applyAction(g.s, g.rules, { type: 'endTurn' });
    expect(() => applyAction(g.s, g.rules, { type: 'laser' })).toThrow(/other teams/);
    // Without a satellite there is nothing to fire.
    const plain = setup(undefined, null);
    expect(() => applyAction(plain.s, plain.rules, { type: 'laser' })).toThrow(/no satellite/);
  });

  it('a map file keeps a satellite only when well formed', () => {
    const g = setup();
    const file = (satellite: unknown) => JSON.stringify({ ...g.map, satellite });
    expect(parseMapFile(file({ owner: 1, hp: 9, charge: 600, extra: 1 })).satellite).toEqual({ owner: 1, hp: 9, charge: 600 });
    for (const bad of [{ owner: 2, hp: 9, charge: 600 }, { owner: 1, hp: 0, charge: 600 }, { owner: 1, hp: 9, charge: 0 }, 'x'])
      expect(parseMapFile(file(bad)).satellite).toBeUndefined();
  });

  it('its scenes play at their moment only', () => {
    const g = setup();
    const map: MapDef = { ...g.map, dialogues: [{ when: { type: 'satellite', is: 'fired' }, lines: [{ face: 'awds:hawke', text: 'laser' }] }] };
    expect(dueDialogues(map, g.s, { type: 'satellite', is: 'fired', day: 1, player: 0 })).toEqual([0]);
    expect(dueDialogues(map, g.s, { type: 'satellite', is: 'charged', day: 1, player: 0 })).toEqual([]);
    expect(dueDialogues(map, g.s, { type: 'blast', day: 1, player: 0 })).toEqual([]);
    const read = parseMapFile(JSON.stringify(map)).dialogues?.[0]?.when;
    expect(read).toEqual({ type: 'satellite', is: 'fired' });
    expect(parseMapFile(JSON.stringify({ ...map, dialogues: [{ ...map.dialogues![0], when: { type: 'satellite', is: 'x' } }] })).dialogues).toBeUndefined();
  });

  it('the first shot brings no explanation once a missile dispersed the charge (both set the game\'s flag 13)', () => {
    const g = setup();
    const say = (is: 'fired' | 'discharged') => ({ when: { type: 'satellite' as const, is }, lines: [{ face: 'awds:hawke', text: is }] });
    const map: MapDef = { ...g.map, dialogues: [say('discharged'), say('fired')] };
    const fired = { type: 'satellite', is: 'fired', day: 3, player: 0 } as const;
    expect(dueDialogues(map, g.s, fired)).toEqual([1]);
    expect(dueDialogues(map, g.s, fired, new Set([0]))).toEqual([]);
  });
});
