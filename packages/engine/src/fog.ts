import { hasSkill, visionRange } from './query.js';
import type { Ruleset } from './rules.js';
import { playerAt, tileIndex, type GameState, type Unit } from './state.js';

/** Terrains that hide units in fog unless an enemy is adjacent (or has piercing vision). */
const COVER = new Set(['wood', 'reef']);

/**
 * Tiles a team sees this turn. Without fog every tile is visible. Woods and
 * reefs are only seen from an adjacent tile; owned properties always see
 * themselves.
 */
export function visibleTiles(s: GameState, rules: Ruleset, team: number): Uint8Array {
  const out = new Uint8Array(s.width * s.height);
  if (!s.fog) {
    out.fill(1);
    return out;
  }
  for (let i = 0; i < s.tiles.length; i++) {
    const owner = s.tiles[i]!.owner;
    if (owner !== null && playerAt(s, owner).team === team) out[i] = 1;
  }
  for (const u of s.units) {
    if (u.carriedBy !== null || playerAt(s, u.owner).team !== team) continue;
    const r = visionRange(s, rules, u);
    const pierce = hasSkill(s, u.owner, 'piercingVision');
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r + Math.abs(dy); dx <= r - Math.abs(dy); dx++) {
        const x = u.x + dx;
        const y = u.y + dy;
        if (x < 0 || y < 0 || x >= s.width || y >= s.height) continue;
        const i = tileIndex(s, x, y);
        if (!pierce && Math.abs(dx) + Math.abs(dy) > 1 && COVER.has(s.tiles[i]!.terrain)) continue;
        out[i] = 1;
      }
    }
  }
  return out;
}

/** Whether `viewerTeam` can see `unit` (dived Subs and hidden Stealths need an adjacent unit). */
export function canSeeUnit(s: GameState, vis: Uint8Array, viewerTeam: number, unit: Unit): boolean {
  if (playerAt(s, unit.owner).team === viewerTeam) return true;
  if (unit.carriedBy !== null) return false;
  if (unit.dived) {
    return s.units.some(
      (v) =>
        v.carriedBy === null &&
        playerAt(s, v.owner).team === viewerTeam &&
        Math.abs(v.x - unit.x) + Math.abs(v.y - unit.y) === 1,
    );
  }
  return vis[tileIndex(s, unit.x, unit.y)] === 1;
}
