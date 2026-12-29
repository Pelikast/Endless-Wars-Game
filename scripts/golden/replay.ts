// Golden determinism check of the engine and the AI: AI-vs-AI games on the demo maps and on
// missions of the three ROMs (when roms/ holds them), hashed action by action.
// Usage: npm run golden:replay > /tmp/replay.txt && diff scripts/golden/reference/replay.txt /tmp/replay.txt
// Names or their beginnings limit it to those maps, to run parts side by side: npm run golden:replay -- aw1:0 aw1:20
// A difference means the engine or the AI no longer plays the same game: a regression, or a rules
// change the owner decided (then update the reference and redeploy the edge functions).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { applyAction, type MapDef } from '@awm/engine';
import { nextAiAction, type AiLevel } from '@awm/ai';
import { fogTrap, startGame, type GameSetup } from '@awm/online';
import { readRom } from '@awm/rom';

const root = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
const h = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);

const maps: { name: string; map: MapDef }[] = [];
for (const f of ['island', 'river', 'houseRules']) maps.push({ name: `demo:${f}`, map: JSON.parse(readFileSync(`${root}/apps/web/src/maps/${f}.json`, 'utf8')) });
const picks: Record<string, number[]> = { aw1: [0, 7, 20, 60, 100, 150], aw2: [2, 9, 22, 45, 120, 180], awds: [4, 15, 28, 50, 110, 140] };
for (const [file, game] of [['AdvanceWars1.gba', 'aw1'], ['AdvanceWars2.gba', 'aw2'], ['AdvanceWars3.nds', 'awds']] as const) {
  const p = `${root}/roms/${file}`;
  if (!existsSync(p)) continue;
  const info = readRom(new Uint8Array(readFileSync(p)));
  const playable = info.missions.filter((m) => m.playable);
  for (const i of picks[game]!) if (playable[i]) maps.push({ name: `${game}:${i}:${playable[i]!.map.name}`, map: playable[i]!.map });
}

const only = process.argv.slice(2);
let total = 0;
for (const { name, map } of maps) {
  if (only.length && !only.some((o) => name.startsWith(o))) continue;
  for (const [seed, level, cap] of [[1, 'hard', 200], [42, 'impossible', 120], [3, 'easy', 200], [11, 'extreme', 120], [5, 'normal', 200]] as [number, AiLevel, number][]) {
    const setup: GameSetup = {
      mapId: name, map, base: map.rules.base,
      cos: map.players.map((p) => p.co ?? null), tagCos: map.players.map((p) => p.tagCo ?? null),
      ai: map.players.map(() => true), aiLevel: map.players.map(() => level), seed,
    };
    let g;
    try { g = startGame(setup); } catch (e) { console.log(`${name} seed=${seed} ${level}: setup error ${(e as Error).message}`); continue; }
    const { rules, state } = g;
    const hash = createHash('sha256');
    let n = 0;
    try {
      while (state.winnerTeam === null && state.day <= 20 && n < cap) {
        const a = fogTrap(state, rules, nextAiAction(state, rules, level)).action;
        hash.update(JSON.stringify(a));
        applyAction(state, rules, a);
        n++;
      }
    } catch (e) { console.log(`${name} seed=${seed} ${level}: error at ${n}: ${(e as Error).message}`); continue; }
    total += n;
    console.log(`${name} seed=${seed} ${level}: n=${n} day=${state.day} winner=${state.winnerTeam} actions=${hash.digest('hex').slice(0, 16)} state=${h(state)}`);
  }
}
console.log(`TOTAL actions ${total}`);
