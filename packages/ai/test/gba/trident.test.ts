import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset, type MapDef } from '@awm/engine';
import { readRom } from '../../../rom/src/index.js';
import { nextAiAction } from '../../src/index.js';

/**
 * AW2 « The Trident » (War Room, aw2:131), the player passing every turn: what Nell's computer buys on each of
 * its first five days, as the emulator plays it (23/12/2026, docs/research/emulator.md § 5 (i)). The map holds
 * two dozen neutral properties, but the soldier cap (sub_08060894) reads army record 0, whose counters the game
 * never fills: the army stops at five Infantry and saves for the Lander, instead of buying a sixth.
 */
const ROM = fileURLToPath(new URL('../../../../roms/AdvanceWars2.gba', import.meta.url));

const EMULATOR = ['infantry infantry infantry infantry', 'infantry', 'lander apc', 'tCopter recon', 'tank artillery'];

/** The units the computer builds on each of its days. */
function purchases(map: MapDef, seed: number): string[] {
  const rules = resolveRuleset(map.rules, GAME_RULES);
  const played: MapDef = { ...map, players: map.players.map((p, i) => ({ ...p, ai: i > 0 })) };
  const s = createGame(played, rules, seed);
  return EMULATOR.map(() => {
    const built: string[] = [];
    applyAction(s, rules, { type: 'endTurn' });
    for (let n = 0; n < 200 && s.current === 1 && s.winnerTeam === null; n++) {
      const action = nextAiAction(s, rules, 'normal');
      if (action.type === 'build') built.push(action.unitType);
      applyAction(s, rules, action);
    }
    return built.join(' ');
  });
}

describe.skipIf(!existsSync(ROM))('AW2 « The Trident » at Normal (the GBA AI)', () => {
  let map: MapDef;
  beforeAll(() => {
    map = readRom(new Uint8Array(readFileSync(ROM))).missions.find((m) => m.id === 'aw2:131')!.map;
  });

  it.each([1, 2, 3, 4])("seed %i: buys the emulator's units on each of the first five days", (seed) => {
    expect(purchases(map, seed)).toEqual(EMULATOR);
  }, 60_000);
});
