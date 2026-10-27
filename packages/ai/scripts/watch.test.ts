// Prints a day-by-day summary of an AI game on a ROM versus map. Not part of `npm test`.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset } from '@awm/engine';
import { readRom } from '../../rom/src/index.js';
import { nextAiAction, type AiLevel } from '../src/index.js';

const path = fileURLToPath(new URL('../../../roms/AdvanceWars2.gba', import.meta.url));
// Run with WATCH=1 npx vitest run scripts/watch.test.ts (MAP, LEVEL, DAYS).
it.skipIf(!existsSync(path) || !process.env.WATCH)('watch', () => {
  const m = readRom(new Uint8Array(readFileSync(path))).missions.find((x) => x.id === (process.env.MAP ?? 'aw2:28'))!.map;
  const map = { ...m, players: m.players.map((p) => ({ ...p, co: 'awds:andy', ai: true })) };
  const rules = resolveRuleset(map.rules, GAME_RULES);
  const s = createGame(map, rules, 1);
  const level = (process.env.LEVEL ?? 'hard') as AiLevel;
  let day = 0;
  const kinds = new Map<string, number>();
  while (s.winnerTeam === null && s.day <= Number(process.env.DAYS ?? 20)) {
    if (s.day !== day) {
      day = s.day;
      const line = s.players.map((p) => {
        const units = s.units.filter((u) => u.owner === p.index);
        const props = s.tiles.filter((t) => t.owner === p.index).length;
        const types = [...new Set(units.map((u) => u.type))].map((t) => `${t}:${units.filter((u) => u.type === t).length}`).join(' ');
        return `P${p.index} $${p.funds} props ${props} units ${units.length} [${types}]`;
      });
      console.log(`day ${day}: ${line.join(' | ')} | ${[...kinds].map(([k, v]) => `${k}:${v}`).join(' ')}`);
      kinds.clear();
    }
    const a = nextAiAction(s, rules, level);
    const k = a.type === 'move' ? a.then.type : a.type;
    kinds.set(k, (kinds.get(k) ?? 0) + 1);
    applyAction(s, rules, a);
  }
  console.log('winner', s.winnerTeam, 'day', s.day);
}, 600_000);
