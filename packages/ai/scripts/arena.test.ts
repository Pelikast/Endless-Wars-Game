// Pits AI levels against each other on the demo maps (both sides, several seeds).
// Not part of `npm test`: npx vitest run scripts/arena.test.ts
// PAIRS='normal-easy,hard-normal' (an AI level, or a Dual Strike behaviour played bare: strike, assault, general, defense),
// SEEDS=2, DAYS=30, ROM_MAPS='awds:15,aw2:4,aw1:20' (versus maps of the working ROMs in roms/, ignored by git,
// instead of the demo maps), VERBOSE=1 (one line per game), TUNE (below).
import { it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset, type Action, type GameState, type MapDef, type Ruleset } from '@awm/engine';
import { AI_LEVELS, nextAiAction, type AiLevel } from '../src/index.js';
import { LEVELS } from '../src/levels.js';
import { dsNextAction } from '../src/ds/turn.js';
import type { AiBehaviour } from '../src/ds/context.js';
import island from '../../../apps/web/src/maps/island.json';
import river from '../../../apps/web/src/maps/river.json';
import houseRules from '../../../apps/web/src/maps/houseRules.json';

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readRom } from '../../rom/src/index.js';

function romMaps(ids: string[]): Record<string, MapDef> {
  const out: Record<string, MapDef> = {};
  for (const file of ['AdvanceWars3.nds', 'AdvanceWars2.gba', 'AdvanceWars1.gba']) {
    const path = fileURLToPath(new URL(`../../../roms/${file}`, import.meta.url));
    if (!existsSync(path) || !ids.some((id) => id.startsWith(file === 'AdvanceWars3.nds' ? 'awds:' : file === 'AdvanceWars2.gba' ? 'aw2:' : 'aw1:'))) continue;
    for (const m of readRom(new Uint8Array(readFileSync(path))).missions) if (ids.includes(m.id)) out[m.id] = m.map;
  }
  return out;
}
const MAPS = process.env.ROM_MAPS ? romMaps(process.env.ROM_MAPS.split(',')) : { island: island as MapDef, river: river as MapDef, houseRules: houseRules as MapDef };
const DAYS = Number(process.env.DAYS ?? 30);
const PAIRS = (process.env.PAIRS ?? 'normal-easy,hard-normal,extreme-hard,impossible-extreme').split(',').map((p) => p.split('-') as [string, string]);
const SEEDS = Number(process.env.SEEDS ?? 2);

// TUNE='easy.options.noPowers=true;hard.behaviour=strike;hard.search={"alternatives":["defense"],"others":0}'
// sets fields of the levels (levels.ts, JSON values or plain words) for an experiment.
for (const kv of (process.env.TUNE ?? '').split(';').filter(Boolean)) {
  const [path, v] = kv.split('=') as [string, string];
  const keys = path.split('.');
  let o: Record<string, unknown> = LEVELS;
  for (const k of keys.slice(0, -1)) o = o[k] as Record<string, unknown>;
  o[keys[keys.length - 1]!] = /^[[{]/.test(v) || v === 'true' || v === 'false' || v === 'null' || !isNaN(Number(v)) ? JSON.parse(v) : v;
}

type Player = (s: GameState, rules: Ruleset) => Action;
function player(name: string): Player {
  if ((AI_LEVELS as readonly string[]).includes(name)) return (s, rules) => nextAiAction(s, rules, name as AiLevel);
  return (s, rules) => dsNextAction(s, rules, name as AiBehaviour);
}

it('arena', () => {
  for (const [a, b] of PAIRS) {
    let wins = 0;
    let games = 0;
    // Time and actions of the first level of the pair, then of the second.
    const ms: [number, number] = [0, 0];
    const actions: [number, number] = [0, 0];
    let slowest = 0;
    let undecided = 0;
    for (const [id, map] of Object.entries(MAPS)) {
      for (let seed = 1; seed <= SEEDS; seed++) {
        for (const side of [0, 1]) {
          const m = { ...map, players: map.players.map((p) => ({ ...p, co: 'awds:andy', tagCo: undefined, ai: true })) };
          const rules = resolveRuleset(m.rules, GAME_RULES);
          const s = createGame(m, rules, seed);
          const players = side === 0 ? [player(a), player(b)] : [player(b), player(a)];
          let n = 0;
          while (s.winnerTeam === null && s.day <= DAYS && n++ < 20000) {
            const t = performance.now();
            const act = players[s.current]!(s, rules);
            const dt = performance.now() - t;
            const k = s.current === side ? 0 : (1 as const);
            ms[k] += dt;
            actions[k]++;
            if (k === 0) slowest = Math.max(slowest, dt);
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
    const per = (k: 0 | 1) => (ms[k] / Math.max(1, actions[k])).toFixed(1);
    console.log(`${a} vs ${b}: ${wins}/${games} won by ${a} (${undecided} decided on worth); ms/action ${a} ${per(0)} (slowest ${slowest.toFixed(0)}), ${b} ${per(1)}`);
  }
}, 7_200_000);
