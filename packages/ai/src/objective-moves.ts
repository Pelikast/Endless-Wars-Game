import {
  pathTo,
  sameTeam,
  seamWeapon,
  structureTargetTile,
  structureWeapon,
  tileIndex,
  unitStats,
  visibleTiles,
  type Action,
  type GameState,
  type Objective,
  type Ruleset,
  type Then,
  type Unit,
} from '@awm/engine';
import { attackTargets, destinations, readyUnits, type Tile, type View } from './options.js';

/**
 * Moves straight at the mission's objectives, for the upper levels' search
 * (search.ts). Dual Strike's computer player does not know objectives (as in
 * the game), so none of its own moves need head for a tile to take, a
 * structure to destroy or a tile to reach; the search only compares moves, so
 * without these it could never pick one. Normal does not search: it is
 * unchanged.
 */

/** What an objective asks of a unit: the tiles to get to, who can, and what it does there. */
interface Goal {
  tiles: Tile[];
  can: (u: Unit) => boolean;
  /** Capture the goal tile it stands on; attack a goal tile in range. */
  act: 'capture' | 'attack' | 'none';
}

function goalOf(s: GameState, rules: Ruleset, o: Objective): Goal | null {
  switch (o.type) {
    case 'capture': {
      const tiles = o.tiles.filter(({ x, y }) => {
        const owner = s.tiles[tileIndex(s, x, y)]?.owner;
        return owner === null || owner === undefined || !sameTeam(s, owner, o.player);
      });
      return tiles.length ? { tiles: tiles.map(({ x, y }): Tile => [x, y]), can: (u) => !!unitStats(rules, u.type).captures, act: 'capture' } : null;
    }
    case 'destroyStructures': {
      const targets = s.structures.filter(
        (st) => !st.destroyed && st.maxHp > 0 && st.owner !== null && !sameTeam(s, st.owner, o.player) && (!o.kind || st.type === o.kind),
      );
      if (!targets.length) return null;
      return { tiles: targets.map(structureTargetTile), can: (u) => targets.some((st) => structureWeapon(rules, u, st) !== null), act: 'attack' };
    }
    case 'destroySeams': {
      const tiles = s.tiles.flatMap((t, i): Tile[] => (t.terrain === 'pipeSeam' ? [[i % s.width, Math.floor(i / s.width)]] : []));
      return tiles.length ? { tiles, can: (u) => seamWeapon(rules, u) !== null, act: 'attack' } : null;
    }
    case 'reach':
      return { tiles: [[o.x, o.y]], can: () => true, act: 'none' };
    default:
      return null;
  }
}

const gap = (x: number, y: number, tiles: Tile[]) => Math.min(...tiles.map(([tx, ty]) => Math.abs(tx - x) + Math.abs(ty - y)));

/**
 * For each objective of the current player's team, the move of the ready unit
 * that gets nearest to it: onto a goal tile to capture it, in range of a goal
 * structure to fire at it, or as close as its move allows. A unit already as
 * close as it can get gives nothing. Ties go to the earlier unit (reading
 * order) and tile.
 */
export function objectiveMoves(s: GameState, rules: Ruleset): Action[] {
  const me = s.current;
  const team = s.players[me]?.team;
  if (team === undefined) return [];
  const view: View = { team, vis: visibleTiles(s, rules, team) };
  const out: Action[] = [];
  for (const o of s.objectives) {
    if (!sameTeam(s, o.player, me)) continue;
    const goal = goalOf(s, rules, o);
    if (!goal) continue;
    let best: { score: number; action: Action } | null = null;
    for (const u of readyUnits(s)) {
      if (!goal.can(u)) continue;
      const before = gap(u.x, u.y, goal.tiles);
      const { reach, ends } = destinations(s, rules, u, view);
      for (const idx of [...ends].sort((a, b) => a - b)) {
        const x = idx % s.width;
        const y = Math.floor(idx / s.width);
        const left = gap(x, y, goal.tiles);
        const moved = x !== u.x || y !== u.y;
        let then: Then = { type: 'wait' };
        let score = left;
        if (goal.act === 'capture' && left === 0) {
          then = { type: 'capture' };
          score = -1;
        } else if (goal.act === 'attack') {
          const shot = attackTargets(s, rules, u, x, y, moved, view).find(([tx, ty]) => goal.tiles.some(([gx, gy]) => gx === tx && gy === ty));
          if (shot) {
            then = { type: 'attack', x: shot[0], y: shot[1] };
            score = -1;
          }
        }
        if (score >= before && score >= 0) continue;
        if (!best || score < best.score) best = { score, action: { type: 'move', unit: u.id, path: pathTo(s, reach, idx), then } };
      }
    }
    if (best) out.push(best.action);
  }
  return out;
}
