import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset, unitAt, type Action, type GameState, type Ruleset } from '@awm/engine';
import { readRom } from '../../../rom/src/index.js';
import { nextAiAction } from '../../src/index.js';
import { aiClass } from '../../src/gba/context.js';

/**
 * AW1 « It's War! » (aw1:129), the owner's complaint of 02/11: the original
 * Olaf army (profile record 20, risk 100, careful 0) keeps its mode 0 units
 * (byte 10 of their lines, aw1.md § 2: its other units are modes 3 and 4, which
 * march) still until a player unit comes within their move and fire, then
 * attacks it whatever the trade (docs/research/gba-ai/aw1.md § 3).
 */
const ROM = fileURLToPath(new URL('../../../../roms/AdvanceWars1.gba', import.meta.url));

/** The computer's turn; its moves of armed mode 0 units other than soldiers. */
function computerTurn(s: GameState, rules: Ruleset): Extract<Action, { type: 'move' }>[] {
  const moves: Extract<Action, { type: 'move' }>[] = [];
  for (let n = 0; n < 100 && s.current === 1 && s.winnerTeam === null; n++) {
    const a = nextAiAction(s, rules, 'normal');
    const u = a.type === 'move' ? s.units.find((o) => o.id === a.unit) : undefined;
    if (a.type === 'move' && u && u.aiMode === 0 && ['direct', 'indirect'].includes(aiClass(rules, u.type))) moves.push(a);
    applyAction(s, rules, a);
  }
  return moves;
}

describe.skipIf(!existsSync(ROM))("AW1 « It's War! » at Normal (the GBA AI)", () => {
  it("Olaf's army stays put until a player unit is in range, then attacks", () => {
    const m = readRom(new Uint8Array(readFileSync(ROM))).missions.find((x) => x.id === 'aw1:129')!;
    const rules = resolveRuleset(m.map.rules, GAME_RULES);
    const s = createGame(m.map, rules, 3);
    expect(s.players[1]!.gbaAiProfile?.record).toBe(20);
    const olaf = () => s.units.filter((u) => u.owner === 1 && u.aiMode === 0 && ['direct', 'indirect'].includes(aiClass(rules, u.type)));
    expect(olaf().length).toBeGreaterThan(0);
    const start = new Map(olaf().map((u) => [u.id, `${u.x},${u.y}`]));
    // The player waits three days: Olaf's armed mode 0 units only ever move to attack (his tank at (6, 3) reaches the
    // player's Anti-Air on day 1), and the others keep their tiles.
    const attackers = new Set<number>();
    for (let day = 0; day < 3; day++) {
      applyAction(s, rules, { type: 'endTurn' });
      for (const a of computerTurn(s, rules)) {
        expect(a.then.type).toBe('attack');
        attackers.add(a.unit);
      }
    }
    expect(attackers.size).toBeLessThan(start.size / 2);
    for (const u of olaf()) if (!attackers.has(u.id)) expect(`${u.x},${u.y}`).toBe(start.get(u.id));
    // A player soldier walks up to two tiles from one of Olaf's tanks: it is attacked at once.
    const tank = olaf().find((u) => u.type === 'tank' && !attackers.has(u.id))!;
    const bait = s.units.find((u) => u.owner === 0 && u.type === 'infantry')!;
    const spot = [[tank.x - 2, tank.y], [tank.x + 2, tank.y], [tank.x, tank.y - 2], [tank.x, tank.y + 2]].find(
      ([x, y]) => x! >= 0 && y! >= 0 && x! < s.width && y! < s.height && !unitAt(s, x!, y!) && rules.terrains[s.tiles[y! * s.width + x!]!.terrain],
    )!;
    bait.x = spot[0]!;
    bait.y = spot[1]!;
    applyAction(s, rules, { type: 'endTurn' });
    const moves = computerTurn(s, rules);
    expect(moves.length).toBeGreaterThan(0);
    expect(moves.every((a) => a.then.type === 'attack')).toBe(true);
    expect(moves.some((a) => a.then.type === 'attack' && a.then.x === spot[0] && a.then.y === spot[1])).toBe(true);
  });
});
