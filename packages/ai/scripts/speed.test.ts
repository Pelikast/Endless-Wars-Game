// Times every level over one whole turn mid-game on a ROM versus map: the mean and the slowest action.
// Not part of `npm test`: SPEED=1 npx vitest run scripts/speed.test.ts (MAP=awds:15, DAY=8).
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import { applyAction, cloneData, createGame, GAME_RULES, resolveRuleset } from '@awm/engine';
import { readRom } from '../../rom/src/index.js';
import { AI_LEVELS, nextAiAction } from '../src/index.js';

const id = process.env.MAP ?? 'awds:15';
const file = id.startsWith('awds:') ? 'AdvanceWars3.nds' : id.startsWith('aw2:') ? 'AdvanceWars2.gba' : 'AdvanceWars1.gba';
const path = fileURLToPath(new URL(`../../../roms/${file}`, import.meta.url));
it.skipIf(!existsSync(path) || !process.env.SPEED)('speed', () => {
  const m = readRom(new Uint8Array(readFileSync(path))).missions.find((x) => x.id === id)!.map;
  const map = { ...m, players: m.players.map((p) => ({ ...p, co: 'awds:andy', tagCo: undefined, ai: true })) };
  const rules = resolveRuleset(map.rules, GAME_RULES);
  const start = createGame(map, rules, 1);
  while (start.day < Number(process.env.DAY ?? 8)) applyAction(start, rules, nextAiAction(start, rules, 'normal'));
  console.log(id, 'units', start.units.length, 'own', start.units.filter((u) => u.owner === start.current).length);
  for (const level of AI_LEVELS) {
    const s = cloneData(start);
    let total = 0;
    let slowest = 0;
    let n = 0;
    while (s.current === start.current && s.winnerTeam === null) {
      const t = performance.now();
      const a = nextAiAction(s, rules, level);
      const dt = performance.now() - t;
      total += dt;
      slowest = Math.max(slowest, dt);
      n++;
      applyAction(s, rules, a);
    }
    console.log(`${level}: ${n} actions, ${(total / n).toFixed(0)} ms mean, ${slowest.toFixed(0)} ms slowest`);
  }
}, 1_800_000);
