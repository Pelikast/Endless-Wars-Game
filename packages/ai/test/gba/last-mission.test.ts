import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset, type GameState, type MapDef, type Ruleset, type UnitTypeId } from '@awm/engine';
import { readRom } from '../../../rom/src/index.js';
import { nextAiAction } from '../../src/index.js';

/**
 * Lot K6: AW2's Last Mission (War Room, `aw2:127`), where the counter purchase sums the threats of the
 * whole team (sub_08062C94), so what the player buys on day 1 changes what Andy buys on day 3
 * (docs/research/gba-ai/build.md § 2.2).
 */
const ROM = fileURLToPath(new URL('../../../../roms/AdvanceWars2.gba', import.meta.url));

/** The player buys `unit` on the first base that accepts it. */
function buildAnywhere(s: GameState, rules: Ruleset, unit: UnitTypeId): void {
  for (let y = 0; y < s.height; y++) {
    for (let x = 0; x < s.width; x++) {
      try {
        applyAction(s, rules, { type: 'build', x, y, unitType: unit });
        return;
      } catch {
        // Not a free base of the player's: try the next tile.
      }
    }
  }
  throw new Error('no base accepted the purchase');
}

describe.skipIf(!existsSync(ROM))('AW2 counter purchase on Last Mission, day 3', () => {
  let map: MapDef;
  let rules: Ruleset;
  // Read in a hook: the body of a skipped describe still runs, and must not open the missing ROM.
  beforeAll(() => {
    map = readRom(new Uint8Array(readFileSync(ROM))).missions.find((m) => m.id === 'aw2:127')!.map;
    rules = resolveRuleset(map.rules, GAME_RULES);
  });

  /** The first unit army 1 (Andy) buys on day 3, the player buying one unit on day 1 and only ending turns after. */
  function andysFirstBuy(playerBuys: UnitTypeId, seed: number): UnitTypeId | undefined {
    const s = createGame(map, rules, seed);
    buildAnywhere(s, rules, playerBuys);
    applyAction(s, rules, { type: 'endTurn' });
    for (let n = 0; n < 2000 && s.day <= 3 && s.winnerTeam === null; n++) {
      if (s.current === 0) {
        applyAction(s, rules, { type: 'endTurn' });
        continue;
      }
      const action = nextAiAction(s, rules, 'normal');
      if (s.day === 3 && s.current === 1 && action.type === 'build') return action.unitType;
      applyAction(s, rules, action);
    }
    return undefined;
  }

  it('answers a Mech with an Anti-Air and an Infantry with Rockets, whatever the seed', () => {
    for (let seed = 1; seed <= 6; seed++) {
      expect(andysFirstBuy('mech', seed), `seed ${seed}`).toBe('antiAir');
      expect(andysFirstBuy('infantry', seed), `seed ${seed}`).toBe('rockets');
    }
  });
});
