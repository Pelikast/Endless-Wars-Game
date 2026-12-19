import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset, type GameState, type Ruleset, type Unit } from '@awm/engine';
import { readRom } from '../../../rom/src/index.js';
import { nextAiAction } from '../../src/index.js';

/**
 * AW1 War Room « Ring Islands » (aw1:113), the researcher's report of 19/12/2026: Sonja's empty Landers wander and
 * block her own ports. The emulator run of the same map (Nell against Sonja and Drake, the player only ending turns,
 * docs/research/emulator.md § 5) gives the tiles below. Two rules of AW1 explain them:
 * - AW1's table 0x083B7BC0 gives an own port the class 1, which no unit has (a Lander is 6): its ships may not end a
 *   move on their own port, so an empty Lander leaves it for the best tile of its reach (a reef: stars 1) and then
 *   parks beside the free port it heads for (0x0806049C, 0x080661F4, 0x08064EE0);
 * - the neutral army's property counters (army record +0x0C..+0x0F, read by 0x080687C4) are always 0 in AW1, so the
 *   soldier cap never sees a free property: Sonja stops at 5 Infantry on day 1 with 11,000 left (0x08066F74).
 */
const ROM = fileURLToPath(new URL('../../../../roms/AdvanceWars1.gba', import.meta.url));
const SONJA = 1;

/** The player ends turns; the computer armies play at Normal. Returns Sonja's army after each of her turns. */
function* sonjaTurns(s: GameState, rules: Ruleset) {
  for (;;) {
    applyAction(s, rules, { type: 'endTurn' });
    while (s.current !== 0 && s.winnerTeam === null) applyAction(s, rules, nextAiAction(s, rules, 'normal'));
    yield s.units.filter((u) => u.owner === SONJA);
  }
}

describe.skipIf(!existsSync(ROM))("AW1 War Room « Ring Islands » at Normal (the GBA AI)", () => {
  it("Sonja's empty Landers leave their ports and park beside them, and she stops at 5 Infantry, as in the emulator", () => {
    const m = readRom(new Uint8Array(readFileSync(ROM))).missions.find((x) => x.id === 'aw1:113')!;
    const rules = resolveRuleset(m.map.rules, GAME_RULES);
    const s = createGame(m.map, rules, 3);
    const turns = sonjaTurns(s, rules);
    // Day 1: five Infantry, not seven (the emulator: funds 16,000 → 11,000 with two bases still free).
    const day1 = turns.next().value!;
    expect(day1.map((u) => u.type)).toEqual(['infantry', 'infantry', 'infantry', 'infantry', 'infantry']);
    // Day 2 buys the first Lander on the port (25,9) and an APC; the emulator's Landers then sail: the first (bought on
    // day 2) (25,9) → the reef (21,9) → (24,9) beside its port; the second (bought on day 3 on (14,5)) (14,5) → (15,5) →
    // (14,6). Later days depend on the dice of the Md Tank's mode (a mode 4 unit with no goal asks for a Lander), not on rules.
    const landers = (units: Unit[]) => units.filter((u) => u.type === 'lander').map((u) => `${u.x},${u.y}`);
    expect(landers(turns.next().value!)).toEqual(['25,9']);
    expect(landers(turns.next().value!)).toEqual(['21,9', '14,5']);
    expect(landers(turns.next().value!)).toEqual(['24,9', '15,5']);
    expect(landers(turns.next().value!)[1]).toBe('14,6');
  });
});
