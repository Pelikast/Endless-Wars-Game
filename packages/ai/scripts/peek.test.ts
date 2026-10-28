import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset } from '@awm/engine';
import { readRom } from '../../rom/src/index.js';
import { nextAiAction } from '../src/index.js';
const path = fileURLToPath(new URL('../../../roms/AdvanceWars2.gba', import.meta.url));
it.skipIf(!process.env.PEEK)('peek', () => {
  const m = readRom(new Uint8Array(readFileSync(path))).missions.find((x) => x.id === (process.env.MAP ?? 'aw2:28'))!.map;
  const map = { ...m, players: m.players.map((p) => ({ ...p, co: 'awds:andy', ai: true })) };
  const rules = resolveRuleset(map.rules, GAME_RULES);
  const s = createGame(map, rules, 1);
  while (s.winnerTeam === null && s.day <= Number(process.env.DAYS ?? 20)) applyAction(s, rules, nextAiAction(s, rules, 'hard'));
  const T: Record<string, string> = { plain: '.', forest: 'f', mountain: '^', road: '=', bridge: '=', river: '~', sea: ' ', shoal: ',', reef: ' ', city: 'o', base: 'b', hq: 'H', airport: 'a', port: 'p', wood: 'f' };
  for (let y = 0; y < s.height; y++) {
    let row = '';
    for (let x = 0; x < s.width; x++) {
      const u = s.units.find((u) => u.x === x && u.y === y && u.carriedBy === null);
      const t = s.tiles[y * s.width + x]!;
      row += u ? (u.owner === 0 ? 'ABCDEFGHIJ' : '0123456789')['infantry mech tank artillery mdTank recon apc rocket antiAir'.split(' ').indexOf(u.type) + 1] ?? (u.owner ? 'z' : 'Z') : T[t.terrain] ?? '?';
    }
    console.log(row);
  }
  console.log(s.width, s.height, 'day', s.day);
}, 600000);
