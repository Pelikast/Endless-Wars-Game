// Soak check of every mission of the ROMs in roms/ (both regions): computer against computer for 8 days, each
// action through `playAction` of @awm/online as the client plays it (the state is copied, a refused
// action throws, and the computer then plays the client's stand-in, `refusalFallback`). Counts
// exceptions, refused actions and broken invariants of the state. Prints a stable summary (the time
// goes to stderr) and exits 1 on any problem.
// Usage: npm run -s golden:soak [-- --level easy|normal|hard|… --every 10 --rom AdvanceWars3-EU.nds]
// (--rom: only that file of roms/, e.g. a European ROM; by default the three North American ones)
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Action, GameId, GameState } from '@awm/engine';
import { AI_LEVELS, nextAiAction, type AiLevel } from '@awm/ai';
import { playAction, startGame, type GameSetup } from '@awm/online';
import { readRom, type RomMission } from '@awm/rom';
import { refusalFallback } from '../../apps/web/src/game/refusals.js';

const DAYS = 8;
/** Actions after which a game that has not reached day 9 counts as stuck. */
const CAP = 1500;
const ROMS: [string, GameId][] = [['AdvanceWars1.gba', 'aw1'], ['AdvanceWars2.gba', 'aw2'], ['AdvanceWars3.nds', 'awds'], ['AdvanceWars2-EU.gba', 'aw2']];

const root = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const level = (arg('level') ?? 'normal') as AiLevel;
const every = Number(arg('every') ?? 1);
const only = arg('rom');
if (!AI_LEVELS.includes(level) || !(every >= 1)) {
  console.log('usage: npm run -s golden:soak [-- --level easy|normal|hard --every 10 --rom <file in roms/>]');
  process.exit(2);
}

/** Problem kind → missions where it happened. */
const problems = new Map<string, string[]>();
const note = (kind: string, mission: string) => {
  const list = problems.get(kind) ?? [];
  if (!list.includes(mission)) list.push(mission);
  problems.set(kind, list);
};

/** The broken invariants of a state (cargo shares its transport's tile). */
function broken(s: GameState): string[] {
  const out: string[] = [];
  const tiles = new Set<number>();
  for (const u of s.units) {
    if (!(u.hp >= 1 && u.hp <= 100)) out.push(`hp ${u.hp}`);
    if (!(u.fuel >= 0)) out.push('fuel < 0');
    if (!(u.ammo >= 0)) out.push('ammo < 0');
    if (u.x < 0 || u.y < 0 || u.x >= s.width || u.y >= s.height) out.push('unit off the map');
    if (u.carriedBy !== null) continue;
    const k = u.y * s.width + u.x;
    if (tiles.has(k)) out.push('two units on one tile');
    tiles.add(k);
  }
  for (const p of s.players) if (!(p.funds >= 0)) out.push('funds < 0');
  return out;
}

/** An `ActionError` made from a crash of the engine (`playAction` wraps it): its message is the error's text. */
const isCrash = (message: string) => /^[A-Z]\w*Error: /.test(message);

interface Played {
  actions: number;
  decided: boolean;
}

/** Plays one action as the client does: refused, the computer plays its stand-in, else ends its turn. */
function step(state: GameState, rules: ReturnType<typeof startGame>['rules'], a: Action, mission: string): GameState {
  try {
    return playAction(state, rules, a).state;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    note(isCrash(message) ? `exception: ${message.slice(0, 100)}` : `refused: ${message}`, mission);
    const fallback = refusalFallback(a);
    if (fallback) {
      try {
        return playAction(state, rules, fallback).state;
      } catch {
        // The stand-in refused too: the turn ends, as on the device.
      }
    }
    return playAction(state, rules, { type: 'endTurn' }).state;
  }
}

function soak(m: RomMission): Played {
  const { map } = m;
  const setup: GameSetup = {
    mapId: m.id,
    map,
    base: m.game,
    cos: map.players.map((p) => p.co ?? null),
    tagCos: map.players.map((p) => p.tagCo ?? null),
    ai: map.players.map(() => true),
    aiLevel: map.players.map(() => level),
    seed: 7,
  };
  const { rules, state: first } = startGame(setup);
  let state = first;
  let n = 0;
  while (state.winnerTeam === null && state.day <= DAYS && n < CAP) {
    let a: Action;
    try {
      a = nextAiAction(state, rules, level);
    } catch (e) {
      note(`exception in the AI: ${e instanceof Error ? e.message.slice(0, 100) : String(e)}`, m.id);
      break;
    }
    state = step(state, rules, a, m.id);
    n++;
    for (const b of new Set(broken(state))) note(`invariant: ${b}`, m.id);
  }
  if (n >= CAP) note(`stuck: ${CAP} actions before day ${DAYS + 1}`, m.id);
  return { actions: n, decided: state.winnerTeam !== null };
}

const t0 = Date.now();
let missions = 0;
for (const [file, game] of only ? [[only, only] as const] : ROMS) {
  const path = `${root}/roms/${file}`;
  if (!existsSync(path)) {
    console.log(`${file}: no ROM`);
    continue;
  }
  const all = readRom(new Uint8Array(readFileSync(path))).missions;
  const picked = all.filter((_, i) => i % every === 0);
  let actions = 0;
  let decided = 0;
  for (const m of picked) {
    try {
      const r = soak(m);
      actions += r.actions;
      if (r.decided) decided++;
    } catch (e) {
      note(`exception: ${e instanceof Error ? e.message.slice(0, 100) : String(e)}`, `${m.id}${m.playable ? '' : ' (not playable)'}`);
    }
  }
  missions += picked.length;
  console.log(`${file}: ${picked.length} of ${all.length} missions, ${picked.filter((m) => !m.playable).length} not playable, ${actions} actions, ${decided} decided`);
}
console.log(`level ${level}, every ${every}, ${DAYS} days: ${missions} missions, ${problems.size} kinds of problem`);
for (const [kind, list] of [...problems].sort(([a], [b]) => a.localeCompare(b))) {
  console.log(`  ${kind} (${list.length}): ${list.slice(0, 10).join(' ')}${list.length > 10 ? ' …' : ''}`);
}
console.error(`${((Date.now() - t0) / 1000).toFixed(0)} s`);
process.exit(problems.size || !missions ? 1 : 0);
