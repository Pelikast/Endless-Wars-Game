import type { GameState } from '@awm/engine';
import { readyUnits, type Tile } from '@awm/ai';

/** Where the game cursor goes: a turn's first tile, a step on the board, the next target or unit of a cycle. */

export const sameTile = (a: Tile, x: number, y: number) => a[0] === x && a[1] === y;

/** Where the cursor starts a turn: the first unit that can act, else the HQ. */
export function homeTile(s: GameState): Tile {
  const u = readyUnits(s)[0];
  if (u) return [u.x, u.y];
  const i = s.tiles.findIndex((t) => t.terrain === 'hq' && t.owner === s.current);
  return i >= 0 ? [i % s.width, Math.floor(i / s.width)] : [0, 0];
}

/** The cursor moved by (dx, dy), kept on the board. */
export function steppedTile(s: GameState, cursor: Tile, dx: number, dy: number): Tile {
  return [Math.max(0, Math.min(s.width - 1, cursor[0] + dx)), Math.max(0, Math.min(s.height - 1, cursor[1] + dy))];
}

/** The tile after the cursor's in `tiles` (before it for a negative dir), wrapping around; from the first one when the cursor is on none. */
export function cycledTile(tiles: readonly Tile[], cursor: Tile, dir: number): Tile | undefined {
  if (!tiles.length) return undefined;
  const i = tiles.findIndex((t) => sameTile(t, cursor[0], cursor[1]));
  const next = tiles[(i + dir + tiles.length) % tiles.length];
  return next && [next[0], next[1]];
}

/** The next unit that can still act after the one under the cursor (the first, or the last for dir -1, when the cursor is on none). */
export function nextReadyTile(s: GameState, cursor: Tile, dir: 1 | -1): Tile | undefined {
  const ready = readyUnits(s);
  const i = ready.findIndex((u) => sameTile(cursor, u.x, u.y));
  const next = ready[i < 0 ? (dir > 0 ? 0 : ready.length - 1) : (i + dir + ready.length) % ready.length];
  return next && [next.x, next.y];
}
