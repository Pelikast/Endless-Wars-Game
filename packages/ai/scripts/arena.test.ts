// Pits AI levels against each other on the demo maps (both sides, several seeds).
// Not part of `npm test`: npx vitest run scripts/arena.test.ts
import { it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset, type MapDef } from '@awm/engine';
import { nextAiAction, type AiLevel } from '../src/index.js';
import island from '../../../apps/web/src/maps/island.json';
import river from '../../../apps/web/src/maps/river.json';
import houseRules from '../../../apps/web/src/maps/houseRules.json';

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readRom } from '../../rom/src/index.js';

// ROM_MAPS='aw2:9,aw2:10' plays versus maps of the working ROMs (roms/, ignored by git) instead of the demo maps.
function romMaps(ids: string[]): Record<string, MapDef> {
  const out: Record<string, MapDef> = {};
  for (const file of ['AdvanceWars2.gba', 'AdvanceWars1.gba']) {
    const path = fileURLToPath(new URL(`../../../roms/${file}`, import.meta.url));
    if (!existsSync(path)) continue;
    for (const m of readRom(new Uint8Array(readFileSync(path))).missions) if (ids.includes(m.id)) out[m.id] = m.map;
  }
  return out;
}
const MAPS = process.env.ROM_MAPS ? romMaps(process.env.ROM_MAPS.split(',')) : ({ island, river, houseRules } as unknown as Record<string, MapDef>);
const DAYS = Number(process.env.DAYS ?? 30);
const PAIRS = (process.env.PAIRS ?? 'normal-easy,hard-normal,extreme-hard,impossible-extreme').split(',').map((p) => p.split('-') as [AiLevel, AiLevel]);
const SEEDS = Number(process.env.SEEDS ?? 2);

import { LEVELS } from '../src/ai.js';
// TUNE='hard.danger=0.4;extreme.search=5' overrides level fields for an experiment.
for (const kv of (process.env.TUNE ?? '').split(';').filter(Boolean)) {
  const [path, v] = kv.split('=') as [string, string];
  const [lvl, field] = path.split('.') as [AiLevel, string];
  (LEVELS[lvl] as unknown as Record<string, unknown>)[field] = isNaN(Number(v)) ? v : Number(v);
}

it('arena', () => {
  for (const [a, b] of PAIRS) {
    let wins = 0;
    let games = 0;
    let ms = 0;
    let actions = 0;
    let undecided = 0;
    for (const [id, map] of Object.entries(MAPS)) {
      for (let seed = 1; seed <= SEEDS; seed++) {
        for (const side of [0, 1]) {
          const m = { ...map, players: map.players.map((p) => ({ ...p, co: 'awds:andy', ai: true })) };
          const rules = resolveRuleset(m.rules, GAME_RULES);
          const s = createGame(m, rules, seed);
          const levels: AiLevel[] = side === 0 ? [a, b] : [b, a];
          let n = 0;
          while (s.winnerTeam === null && s.day <= DAYS && n++ < 20000) {
            const t = performance.now();
            const act = nextAiAction(s, rules, levels[s.current]!);
            ms += performance.now() - t;
            actions++;
            applyAction(s, rules, act);
          }
          games++;
          if (s.winnerTeam === s.players[side]!.team) wins++;
          else if (s.winnerTeam === null) {
            // Undecided: the side with more units and properties (in funds) takes it.
            const worth = (p: number) =>
              s.units.reduce((v, u) => v + (u.owner === p ? (rules.units[u.type]!.cost * u.hp) / 100 : 0), 0) + s.tiles.filter((t) => t.owner === p).length * 1000;
            const d = worth(side) - worth(1 - side);
            wins += d > 0 ? 1 : d < 0 ? 0 : 0.5;
            undecided++;
          }
          if (process.env.VERBOSE) console.log(id, seed, side, s.winnerTeam === null ? '-' : s.winnerTeam === s.players[side]!.team ? a : b, s.day);
        }
      }
    }
    console.log(`${a} vs ${b}: ${wins}/${games} won by ${a} (${undecided} decided on worth), ${(ms / actions).toFixed(1)} ms/action`);
  }
}, 1_800_000);
