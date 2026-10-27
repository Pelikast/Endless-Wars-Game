// Times one decision per level mid-game on a ROM versus map. Not part of `npm test`.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset } from '@awm/engine';
import { readRom } from '../../rom/src/index.js';
import { nextAiAction, type AiLevel } from '../src/index.js';

const path = fileURLToPath(new URL('../../../roms/AdvanceWars2.gba', import.meta.url));
// Run with SPEED=1 npx vitest run scripts/speed.test.ts (MAP, DAY).
it.skipIf(!existsSync(path) || !process.env.SPEED)('speed', () => {
  const m = readRom(new Uint8Array(readFileSync(path))).missions.find((x) => x.id === (process.env.MAP ?? 'aw2:28'))!.map;
  const map = { ...m, players: m.players.map((p) => ({ ...p, co: 'awds:andy', ai: true })) };
  const rules = resolveRuleset(map.rules, GAME_RULES);
  const s = createGame(map, rules, 1);
  while (s.day < Number(process.env.DAY ?? 8)) applyAction(s, rules, nextAiAction(s, rules, 'hard'));
  console.log('units', s.units.length, 'ready', s.units.filter((u) => u.owner === s.current).length);
  for (const lvl of ['hard', 'extreme', 'impossible'] as AiLevel[]) {
    const t = performance.now();
    nextAiAction(s, rules, lvl);
    console.log(lvl, (performance.now() - t).toFixed(0), 'ms');
  }
}, 600_000);
