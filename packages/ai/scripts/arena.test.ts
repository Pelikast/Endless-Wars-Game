// Pits AI levels against each other on the demo maps (both sides, several seeds).
// Not part of `npm test`: npx vitest run scripts/arena.test.ts
import { it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset, type MapDef } from '@awm/engine';
import { nextAiAction, type AiLevel } from '../src/index.js';
import island from '../../../apps/web/src/maps/island.json';
import river from '../../../apps/web/src/maps/river.json';
import houseRules from '../../../apps/web/src/maps/houseRules.json';

const MAPS = { island, river, houseRules } as unknown as Record<string, MapDef>;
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
    for (const [id, map] of Object.entries(MAPS)) {
      for (let seed = 1; seed <= SEEDS; seed++) {
        for (const side of [0, 1]) {
          const m = { ...map, players: map.players.map((p) => ({ ...p, co: 'awds:andy', ai: true })) };
          const rules = resolveRuleset(m.rules, GAME_RULES);
          const s = createGame(m, rules, seed);
          const levels: AiLevel[] = side === 0 ? [a, b] : [b, a];
          let n = 0;
          while (s.winnerTeam === null && s.day <= 30 && n++ < 6000) {
            const t = performance.now();
            const act = nextAiAction(s, rules, levels[s.current]!);
            ms += performance.now() - t;
            actions++;
            applyAction(s, rules, act);
          }
          games++;
          if (s.winnerTeam === side) wins++;
          else if (s.winnerTeam === null) wins += 0.5;
          void id;
        }
      }
    }
    console.log(`${a} vs ${b}: ${wins}/${games} won by ${a}, ${(ms / actions).toFixed(1)} ms/action`);
  }
}, 1_800_000);
