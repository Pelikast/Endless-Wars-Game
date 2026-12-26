/** Which COs a challenge can draw, and the colour each one brings. */
import { GAME_RULES, type Army, type GameId } from '@awm/engine';
import type { Draw } from './random.js';

/**
 * Left out: AW1's second Sturm (the final mission's copy of him) and AW2's Sturm (the game's last boss:
 * +20 attack and defence and no terrain cost, far above every other CO of his game).
 */
const EXCLUDED = new Set(['aw1:sturm2', 'aw2:sturm']);

/** Each CO's army in the games. */
const NATIONS: Record<Army, readonly string[]> = {
  orangeStar: ['andy', 'max', 'sami', 'nell', 'hachi', 'jake', 'rachel'],
  blueMoon: ['olaf', 'grit', 'colin', 'sasha'],
  greenEarth: ['eagle', 'drake', 'jess', 'javier'],
  yellowComet: ['kanbei', 'sonja', 'sensei', 'grimm'],
  blackHole: ['sturm', 'flak', 'lash', 'adder', 'hawke', 'jugger', 'koal', 'kindle', 'vonBolt'],
};

const ARMY_LIST = Object.keys(NATIONS) as Army[];

export function coPool(base: GameId): string[] {
  return Object.keys(GAME_RULES[base].cos)
    .map((id) => `${base}:${id}`)
    .filter((key) => !EXCLUDED.has(key))
    .sort();
}

const armyOf = (key: string): Army => ARMY_LIST.find((a) => NATIONS[a].includes(key.split(':')[1] ?? '')) ?? 'blackHole';

/** Two different COs and two different army colours: each CO's own, the second one redrawn when both share it. */
export function drawSides(draw: Draw, base: GameId): { cos: [string, string]; armies: [string, string] } {
  const pool = coPool(base);
  const first = draw.pick(pool);
  const second = draw.pick(pool.filter((k) => k !== first));
  const army = armyOf(first);
  const other = armyOf(second);
  return { cos: [first, second], armies: [army, other !== army ? other : draw.pick(ARMY_LIST.filter((a) => a !== army))] };
}
