import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset, type MapDef } from '@awm/engine';
import { readRom } from '../../../rom/src/index.js';
import { nextAiAction } from '../../src/index.js';

/**
 * AW1 « Battle Mystery! » (Andy, aw1:156 and aw1:157), fog maps, the player passing every turn: where
 * Drake's army stands at the end of each of its turns, as measured in the emulator on 23/12/2026
 * (docs/FEEDBACK-2026-12.md, lot K). Three rules of the original decide it: the computer sees every tile
 * but woods and reefs (AW1 0x0801DF08), a mode 4 unit whose target stands on ground it cannot enter goes
 * by plain distance (0x08065B58), and an enemy out of reach is left out of the threat bitmap
 * (0x080690C8). Without the first, no ship of Drake's moves at all. The original rolls dice for its
 * careful moves, so the emulator's tile has to be among the tiles the port takes over several seeds
 * (and equal to it wherever all seeds agree).
 */
const ROM = fileURLToPath(new URL('../../../../roms/AdvanceWars1.gba', import.meta.url));
const SEEDS = 24;

/** Drake's units in the map's order, each day. */
const EMULATOR: Record<string, string[]> = {
  'aw1:156': [
    '5,13 11,13 8,10 8,14 17,7 12,0 17,4 16,1 3,7 10,8 11,12',
    '3,14 8,13 8,10 8,14 17,7 6,0 14,0 12,0 3,6 10,8 11,12',
    '2,15 5,13 8,10 8,14 17,7 6,0 7,0 9,0 3,6 10,8 11,12',
  ],
  'aw1:156:hard': [
    '5,13 11,13 8,10 3,10 12,3 13,12 8,14 17,7 3,13 12,0 3,7 17,5 16,1 6,9 13,7 10,8 12,6',
    '3,14 8,13 8,10 3,9 12,3 13,12 8,14 17,7 3,13 6,0 2,5 15,0 12,0 6,9 17,4 10,8 12,6',
    '2,15 5,13 8,10 3,9 12,3 13,12 8,14 17,7 3,13 6,0 3,6 8,0 9,0 6,9 14,0 10,8 12,6',
  ],
};

/** For each of `days` turns of the computer, and each of its units, the tiles taken over the seeds. */
function computerTiles(map: MapDef, days: number): Set<string>[][] {
  const rules = resolveRuleset(map.rules, GAME_RULES);
  // A mission's map does not say who plays each army: as in the app, Drake's is the computer's.
  const played: MapDef = { ...map, players: map.players.map((p, i) => ({ ...p, ai: i > 0 })) };
  const out: Set<string>[][] = Array.from({ length: days }, () => []);
  for (let seed = 1; seed <= SEEDS; seed++) {
    const s = createGame(played, rules, seed);
    const theirs = s.units.filter((u) => u.owner === 1).map((u) => u.id);
    for (let day = 0; day < days; day++) {
      applyAction(s, rules, { type: 'endTurn' });
      for (let n = 0; n < 200 && s.current === 1 && s.winnerTeam === null; n++) applyAction(s, rules, nextAiAction(s, rules, 'normal'));
      theirs.forEach((id, k) => {
        const u = s.units.find((v) => v.id === id);
        (out[day]![k] ??= new Set()).add(u ? `${u.x},${u.y}` : 'gone');
      });
    }
  }
  return out;
}

describe.skipIf(!existsSync(ROM))('AW1 « Battle Mystery! » at Normal (the GBA AI)', () => {
  let missions: ReturnType<typeof readRom>['missions'];
  beforeAll(() => {
    missions = readRom(new Uint8Array(readFileSync(ROM))).missions;
  });
  const mapOf = (id: string) => missions.find((m) => m.id === id)!.map;

  it.each(Object.keys(EMULATOR))("%s: every unit can end each of three days on the emulator's tile", (id) => {
    const taken = computerTiles(mapOf(id), 3);
    EMULATOR[id]!.forEach((line, day) => {
      const tiles = line.split(' ');
      expect(taken[day]).toHaveLength(tiles.length);
      const missed = tiles.flatMap((tile, k) => (taken[day]![k]!.has(tile) ? [] : [`day ${day + 1}, unit ${k}: ${tile}, port ${[...taken[day]![k]!].join(' ')}`]));
      expect(missed).toEqual([]);
    });
  }, 60_000);

  it('aw1:157: the Battleship of slot 14 ends day 3 on (6,8): enemies too far off to reach it are no threat', () => {
    const map = mapOf('aw1:157');
    // The army's slot 14, counted from 1 as the cartridge does.
    const k = 13;
    expect(map.units.filter((u) => u.owner === 1)[k]!.type).toBe('battleship');
    expect([...computerTiles(map, 3)[2]![k]!]).toEqual(['6,8']);
  }, 60_000);
});
