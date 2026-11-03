import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, pathTo, resolveRuleset, tileIndex, visibleTiles, type Action, type GameState, type MapDef, type Ruleset } from '@awm/engine';
import { readRom } from '../../../rom/src/index.js';
import { AI_REVISION, nextAiAction, type AiLevel } from '../../src/index.js';
import { destinations } from '../../src/options.js';

/**
 * AW1 Field Training "Troop Orders" (2 infantry against 2, par 3 days): the
 * owner's test case. Rank A asks for a win by day 5 with no unit lost.
 */
const ROM = fileURLToPath(new URL('../../../../roms/AdvanceWars1.gba', import.meta.url));

/** The player's moves day by day: unit id, end tile, attacked tile. */
const LINE: [number, number, number, [number, number]?][][] = [
  [[1, 5, 3], [2, 2, 6]],
  [[1, 6, 3], [2, 4, 6]],
  [[1, 7, 4, [7, 5]], [2, 6, 5, [7, 5]]],
  [[1, 8, 6, [8, 7]], [2, 7, 7, [8, 7]]],
  [[1, 8, 8, [7, 8]]],
];

function play(map: MapDef, rules: Ruleset, seed: number, level: AiLevel, aiRevision: number) {
  const s = createGame(map, rules, seed);
  s.aiRevision = aiRevision;
  const ai: string[] = [];
  for (const day of LINE) {
    for (const [id, x, y, at] of day) {
      if (s.winnerTeam !== null) break;
      const u = s.units.find((o) => o.id === id)!;
      const reach = destinations(s, rules, u, { team: 1, vis: visibleTiles(s, rules, 1) }).reach;
      applyAction(s, rules, { type: 'move', unit: id, path: pathTo(s, reach, tileIndex(s, x, y)), then: at ? { type: 'attack', x: at[0], y: at[1] } : { type: 'wait' } });
    }
    if (s.winnerTeam !== null) break;
    applyAction(s, rules, { type: 'endTurn' });
    aiTurn(s, rules, ai, level);
  }
  return { s, ai };
}

function aiTurn(s: GameState, rules: Ruleset, log: string[], level: AiLevel): void {
  for (let n = 0; n < 50 && s.current === 1 && s.winnerTeam === null; n++) {
    const a: Action = nextAiAction(s, rules, level);
    log.push(JSON.stringify(a));
    applyAction(s, rules, a);
  }
}

/**
 * The line was written against Dual Strike's AI: Normal is checked at AI revision 0 (Dual Strike's
 * General), which ranked games started before session 54 still replay. From revision 1 Normal plays
 * AW1's own AI, whose soldiers wait on this map until the player comes in range (the ranks against it
 * are measured again in stage 5 of docs/research/gba-ai/design.md).
 */
describe.skipIf(!existsSync(ROM)).each([['normal', 0], ['easy', AI_REVISION]] as const)('Troop Orders against the %s AI (revision %i)', (level, aiRevision) => {
  const m = readRom(new Uint8Array(readFileSync(ROM))).missions.find((x) => x.id === 'aw1:115')!.map;
  const map = { ...m, players: m.players.map((p, i) => ({ ...p, ai: i === 1 })) };
  const rules = resolveRuleset(map.rules, GAME_RULES);

  it('can be won by day 5 without a loss (rank A), whatever the luck', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const { s } = play(map, rules, seed, level, aiRevision);
      expect([s.winnerTeam, s.day <= 5, s.stats.unitsLost[0]]).toEqual([1, true, 0]);
    }
  });

  it('answers the same game with the same moves', () => {
    expect(play(map, rules, 6, level, aiRevision).ai).toEqual(play(map, rules, 6, level, aiRevision).ai);
  });
});
