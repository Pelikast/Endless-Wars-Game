import { powerIndex, type GameEvent, type GameState, type Unit } from '@awm/engine';
import type { Tile } from '@awm/ai';
import type { Sight } from './blasts.js';
import type { Shot, ShotHit } from './shots.js';

/**
 * The powers that strike a radius-2 diamond of the map (engine `activateEffects`), with how many
 * sites, the damage of each and what falls there: Von Bolt's bolt (sturmds `gExMachinaScript`),
 * Rachel's three missiles (`gCoveringFireScript`, each a silo missile's fall), Sturm's meteor
 * (AW2 `sub_08044A88`, AW1 0x0801CC5C).
 */
const STRIKES: Readonly<Record<string, { count: number; damage: number; kind: 'bolt' | 'missile' | 'meteor' }>> = {
  ExMachina: { count: 1, damage: 30, kind: 'bolt' },
  CoveringFire: { count: 3, damage: 30, kind: 'missile' },
  MeteorStrike: { count: 1, damage: 80, kind: 'meteor' },
  MeteorStrike4: { count: 1, damage: 40, kind: 'meteor' },
};
/** The diamond a strike hits (`Map_AddTileOffset` list 2). */
const REACH = 2;

/** Does this power strike the map (it then shows its strikes instead of an effect on each unit)? */
export function strikes(e: Extract<GameEvent, { type: 'power' }>, s: GameState): boolean {
  return !!strikeOf(e, s);
}

function strikeOf(e: Extract<GameEvent, { type: 'power' }>, s: GameState) {
  const block = s.players[e.player]?.co?.blocks[powerIndex(e.which)];
  return block?.activate ? STRIKES[block.activate] : undefined;
}

/**
 * The shots of a power that strikes the map, in the game's order, on the sites the engine picked
 * (`strikeSites`). Every strike shows, as the game scrolls to it whatever the fog; only the HP of
 * the units the viewer sees pop.
 */
export function powerStrikes(e: Extract<GameEvent, { type: 'power' }>, s: GameState, before: ReadonlyMap<number, Unit>, sight: Sight): Shot[] {
  const strike = strikeOf(e, s);
  if (!strike) return [];
  const team = (owner: number) => s.players[owner]?.team;
  const seen = (u: Unit) => team(u.owner) === sight.team || !!sight.vis[u.y * s.width + u.x];
  return strikeSites(before, s.units, s.width, s.height, strike.count, strike.damage).map((at) => {
    const hits: ShotHit[] = [];
    for (const u of s.units) {
      const was = before.get(u.id);
      if (was && u.carriedBy === null && u.hp < was.hp && near(u, at) && seen(u)) hits.push({ tile: [u.x, u.y], hp: u.hp });
    }
    return strike.kind === 'missile' ? { kind: 'silo', from: null, to: at, hits } : { kind: strike.kind, at, hits };
  });
}

const near = (u: Unit, [x, y]: Tile) => Math.abs(u.x - x) + Math.abs(u.y - y) <= REACH;

/**
 * Where `count` strikes of `damage` fell, read back from what they did (the engine keeps no
 * record of it): each site is the first tile, row by row, whose diamond holds the most units still
 * owed a hit and no unit that took none (power damage spares only units at 1 HP and Oozium). For
 * one strike this is the engine's own pick (`Strike_FindBestSite` keeps the first best tile, and
 * the best tile is the first one hitting exactly these units); for Rachel's three it is a cover of
 * the hits. `before`: the units before the power; `units`: after it.
 */
export function strikeSites(before: ReadonlyMap<number, Unit>, units: readonly Unit[], width: number, height: number, count: number, damage: number): Tile[] {
  // Hits each hurt unit still owes: exact from the HP it lost, any number once it is down to 1 HP.
  const owed = new Map<Unit, number>();
  const spared: Unit[] = [];
  for (const u of units) {
    const was = before.get(u.id);
    if (!was || u.carriedBy !== null || u.type === 'oozium') continue;
    if (u.hp < was.hp) owed.set(u, u.hp <= 1 ? Infinity : Math.max(1, Math.round((was.hp - u.hp) / damage)));
    else if (was.hp > 1) spared.push(u);
  }
  const covered = new Set<Unit>();
  const sites: Tile[] = [];
  while (sites.length < count) {
    let best: Tile | null = null;
    let bestScore = 0;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        if (spared.some((u) => near(u, [x, y]))) continue;
        let score = 0;
        let valid = true;
        for (const [u, left] of owed) {
          if (!near(u, [x, y])) continue;
          if (left <= 0) valid = false;
          else if (left !== Infinity || !covered.has(u)) score++;
        }
        if (valid && score > bestScore) {
          bestScore = score;
          best = [x, y];
        }
      }
    if (!best) break;
    for (const [u, left] of owed)
      if (near(u, best)) {
        owed.set(u, left - 1);
        covered.add(u);
      }
    sites.push(best);
  }
  return sites;
}
