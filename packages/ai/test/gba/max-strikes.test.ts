import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset, type GameState } from '@awm/engine';
import { readRom } from '../../../rom/src/index.js';
import { nextAiAction } from '../../src/index.js';

/**
 * AW1 « Max Strikes! » (hard campaign, aw1:132:hard), the researcher's report
 * of 18/12/2026: on day 1 Olaf's ships and most of his army move, only a few
 * Md Tanks and Rockets stay. Their lines carry the mode in byte 10, which
 * 0x08018958 copies to +0x0B (docs/research/gba-ai/aw1.md § 2); the emulator
 * run of the researcher's state (docs/research/emulator.md § 5a) moves all
 * 13 units of mode 3 and 4 and none of the 5 of mode 0, to the tiles below.
 */
const ROM = fileURLToPath(new URL('../../../../roms/AdvanceWars1.gba', import.meta.url));

describe.skipIf(!existsSync(ROM))("AW1 « Max Strikes! » (hard) on day 1 at Normal (the GBA AI)", () => {
  it("moves Olaf's ships and every unit of mode 3 or 4, and keeps the mode 0 units still", () => {
    const m = readRom(new Uint8Array(readFileSync(ROM))).missions.find((x) => x.id === 'aw1:132:hard')!;
    const rules = resolveRuleset(m.map.rules, GAME_RULES);
    const s: GameState = createGame(m.map, rules, 3);
    const olaf = s.units.filter((u) => u.owner === 1);
    const start = new Map(olaf.map((u) => [u.id, `${u.x},${u.y}`]));
    applyAction(s, rules, { type: 'endTurn' });
    for (let n = 0; n < 200 && s.current === 1 && s.winnerTeam === null; n++) applyAction(s, rules, nextAiAction(s, rules, 'normal'));
    const at = (u: { x: number; y: number }) => `${u.x},${u.y}`;
    const moved = (u: { id: number; x: number; y: number }) => start.get(u.id) !== at(u);
    const byMode = (mode: number) => olaf.filter((u) => u.aiMode === mode);
    expect(byMode(0)).toHaveLength(5);
    expect(byMode(0).some(moved)).toBe(false);
    expect([...byMode(3), ...byMode(4)].every(moved)).toBe(true);
    // Where the original's units stand after its turn (emulator, same units; the Mechs' tiles depend on the dice).
    const landed = (type: string) => olaf.filter((u) => u.type === type && u.aiMode === 4).map(at);
    expect(landed('battleship')).toEqual(['8,8', '6,9', '8,10', '12,8']);
    expect(landed('mdTank')).toEqual(['5,2', '17,5']);
    expect(landed('tank')).toEqual(['9,2', '12,2', '17,4']);
    expect(landed('artillery')).toEqual(['12,3', '17,6']);
  });
});
