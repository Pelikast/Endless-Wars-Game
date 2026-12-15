import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset, unitAt, type MapDef } from '@awm/engine';
import { readRom } from '../../rom/src/index.js';
import { AI_LEVELS, nextAiAction } from '../src/index.js';

const plain = (tiles: number) => Array.from({ length: tiles }, () => ({ terrain: 'plain' as const }));

/** Two infantry of Blue Moon facing one of Orange Star, Blue Moon's day 1 scripted. */
const map: MapDef = {
  formatVersion: 1,
  name: 't',
  width: 8,
  height: 3,
  tiles: plain(24),
  units: [
    { type: 'infantry', owner: 0, x: 0, y: 1 },
    { type: 'infantry', owner: 1, x: 5, y: 1 },
    { type: 'infantry', owner: 1, x: 7, y: 0 },
  ],
  players: [{ army: 'orangeStar' }, { army: 'blueMoon', ai: true }],
  rules: { base: 'aw1' },
  scriptedTurns: [
    {
      player: 1,
      day: 1,
      orders: [
        { x: 5, y: 1, path: [[4, 1], [3, 1], [2, 1]] },
        // Its path runs off its 3 move points: passed over, as the presses would do nothing.
        { x: 7, y: 0, path: [[6, 0], [5, 0], [4, 0], [3, 0], [2, 0]] },
      ],
    },
    { player: 1, day: 2, orders: [{ x: 2, y: 1, path: [], fire: true }] },
  ],
};

describe('scripted turns', () => {
  const rules = resolveRuleset(map.rules, GAME_RULES);

  it('plays the recorded orders at every level, then ends the turn; the other days are the computer\'s', () => {
    for (const level of AI_LEVELS) {
      const s = createGame(map, rules, 1);
      applyAction(s, rules, { type: 'endTurn' });
      const first = nextAiAction(s, rules, level);
      expect(first).toEqual({ type: 'move', unit: 2, path: [[4, 1], [3, 1], [2, 1]], then: { type: 'wait' } });
      applyAction(s, rules, first);
      expect(nextAiAction(s, rules, level)).toEqual({ type: 'endTurn' });
      applyAction(s, rules, { type: 'endTurn' });
      // Day 2: the person moves next to the infantry, which fires at it as written (the first entry of its menu).
      applyAction(s, rules, { type: 'move', unit: 1, path: [[1, 1]], then: { type: 'wait' } });
      applyAction(s, rules, { type: 'endTurn' });
      expect(nextAiAction(s, rules, level)).toEqual({ type: 'move', unit: 2, path: [], then: { type: 'attack', x: 1, y: 1 } });
    }
  });

  it('copies the turns into the game, not shared with the map', () => {
    const s = createGame(map, rules, 1);
    expect(s.scriptedTurns).toEqual(map.scriptedTurns);
    expect(s.scriptedTurns).not.toBe(map.scriptedTurns);
  });
});

const ROM = fileURLToPath(new URL('../../../roms/AdvanceWars1.gba', import.meta.url));

describe.skipIf(!existsSync(ROM))('Troop Orders, day 1', () => {
  it('Olaf moves his two infantry as the tutorial recorded it (a player saw him stand still in 0.1.1)', () => {
    const m = readRom(new Uint8Array(readFileSync(ROM))).missions.find((x) => x.id === 'aw1:115')!.map;
    const game = { ...m, players: m.players.map((p, i) => ({ ...p, ai: i === 1 })) };
    const rules = resolveRuleset(game.rules, GAME_RULES);
    for (const level of AI_LEVELS) {
      const s = createGame(game, rules, 1);
      applyAction(s, rules, { type: 'endTurn' });
      for (let n = 0; n < 10 && s.current === 1; n++) applyAction(s, rules, nextAiAction(s, rules, level));
      expect([unitAt(s, 10, 5)?.owner, unitAt(s, 13, 7)?.owner, unitAt(s, 13, 5), unitAt(s, 13, 8)], level).toEqual([1, 1, undefined, undefined]);
    }
  });
});
