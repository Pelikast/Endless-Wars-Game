import { attackRange, movePoints, unitStats } from '@awm/engine';
import { phantom } from './kinds.js';
import { fillMoves, ringAround, WHOLE_MAP } from './range.js';
import { ownTeam, SKIPPED, type Board } from './sites.js';

/**
 * The purchases' maps of enemy Subs and of pipes (ai_build_checks.c,
 * ai_build_pick.c): where a new Cruiser is wanted, where a Piperunner is.
 */

/** A unit's reach (blocked by other teams when `block`) plus the ring around it: tile -> cost, 111 on the ring. */
function reachAndRing(b: Board, u: Parameters<typeof fillMoves>[1], cap: number, block: boolean, rings = 1): Int16Array {
  const { t } = b;
  const map = fillMoves(t, u, u.y * t.s.width + u.x, cap, block);
  let front: number[] = [];
  for (let i = 0; i < map.length; i++) if (map[i]! >= 0) front.push(i);
  for (let r = 0; r < rings; r++) {
    const next = [...ringAround(t, front)].filter((i) => map[i]! < 0);
    for (const i of next) map[i] = WHOLE_MAP + 1 + r;
    front = front.concat(next);
  }
  return map;
}

/**
 * The enemy Subs' reach over the sea, for the Cruiser steps. `count`
 * (Ai_CountEnemySubReach, step 4): how many Subs reach or flank each tile
 * this turn, those a Cruiser of the team already watches left out.
 * Otherwise (Ai_BuildEnemySubReachMap, step 5): the cheapest walk of a Sub
 * over 20 HP to each tile, 127 where none goes, those near an own Cruiser of
 * 40 HP or more left out.
 */
export function subReach(b: Board, count: boolean): Int16Array {
  const { t } = b;
  const out = new Int16Array(t.s.tiles.length).fill(count ? 0 : 127);
  for (const u of b.at) {
    if (!u || ownTeam(b, u) || u.type !== 'sub' || (!count && u.hp <= 20)) continue;
    const map = count ? reachAndRing(b, u, movePoints(t.s, t.rules, u), true) : reachAndRing(b, u, WHOLE_MAP, false);
    const watched = map.some((c, i) => {
      const o = b.at[i];
      return c >= 0 && !!o && o.type === 'cruiser' && (count ? ownTeam(b, o) : o.owner === t.me && o.hp >= 40);
    });
    if (watched) continue;
    map.forEach((c, i) => {
      if (c < 0) return;
      out[i] = count ? out[i]! + 1 : Math.min(out[i]!, c);
    });
  }
  return out;
}

/**
 * AiSite_ScorePiperunnerNeed: for a base next to a pipe, the armed enemies a
 * Piperunner from there could reach or fire at (4 for an enemy Piperunner),
 * plus 4, in eighths, less the own Piperunners that could get there.
 */
export function scorePiperunnerNeed(b: Board): void {
  const { t } = b;
  const { s, rules } = t;
  if (!rules.units.piperunner) return;
  for (const site of b.sites) {
    if (site.kind === SKIPPED || site.type !== 'base') continue;
    const x = site.idx % s.width;
    const y = Math.floor(site.idx / s.width);
    const byPipe = [[-1, 0], [1, 0], [0, -1], [0, 1]].some(([dx = 0, dy = 0]) => {
      const tile = s.tiles[(y + dy) * s.width + x + dx];
      return x + dx >= 0 && x + dx < s.width && !!tile && (tile.terrain === 'pipe' || tile.terrain === 'pipeSeam');
    });
    if (!byPipe) continue;
    const runner = phantom(s.width, 'piperunner', site.idx, t.me);
    const map = reachAndRing(b, runner, WHOLE_MAP, true, attackRange(s, rules, runner)[1]);
    let own = 0;
    let enemies = 0;
    map.forEach((c, i) => {
      const u = b.at[i];
      if (c < 0 || !u) return;
      if (u.owner === t.me) {
        if (c <= WHOLE_MAP && u.type === 'piperunner') own++;
      } else if (!ownTeam(b, u) && unitStats(rules, u.type).maxRange !== 0) enemies += u.type === 'piperunner' ? 4 : 1;
    });
    site.score = ((enemies + 4) >> 3) - own;
  }
}
