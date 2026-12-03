/** Where a game's camera looks: where it starts, on what matters to a player (never on empty sea), and which of the computer's moves it follows. */
import { isProperty, tileIndex, unitById, type Action, type GameState, type TerrainId, type TileState, type Unit } from '@awm/engine';
import type { Tile } from '@awm/ai';

/** What `startFocus` reads of a game. */
export interface FocusBoard {
  width: number;
  height: number;
  tiles: readonly Pick<TileState, 'terrain' | 'owner'>[];
  units: readonly Pick<Unit, 'owner' | 'x' | 'y' | 'carriedBy'>[];
}

/**
 * The tile a close camera starts on for `player`: of their units and HQ (their properties when
 * they have neither), the one nearest the middle of them all, so the view holds as much of the
 * army as it can and always stands on something of theirs (the middle of an army split over two
 * islands is sea). The map's middle for a player with nothing.
 */
export function startFocus(s: FocusBoard, player: number): Tile {
  const owned = (keep: (terrain: TerrainId) => boolean): Tile[] =>
    s.tiles.flatMap<Tile>((t, i) => (t.owner === player && keep(t.terrain) ? [[i % s.width, Math.floor(i / s.width)]] : []));
  const units: Tile[] = s.units.filter((u) => u.owner === player && u.carriedBy === null).map((u) => [u.x, u.y]);
  let own = [...units, ...owned((terrain) => terrain === 'hq')];
  if (!own.length) own = owned(isProperty);
  if (!own.length) return [Math.floor(s.width / 2), Math.floor(s.height / 2)];
  const mx = own.reduce((sum, t) => sum + t[0], 0) / own.length;
  const my = own.reduce((sum, t) => sum + t[1], 0) / own.length;
  const away = (t: Tile) => (t[0] - mx) ** 2 + (t[1] - my) ** 2;
  return own.reduce((best, t) => (away(t) < away(best) ? t : best));
}

/**
 * What the cursor and the camera follow of a computer's move or build: where it ends, and where a
 * move started (kept in view too when both fit). In fog, only what the human sees (`vis`, their
 * team's sight): null for an end they do not see, and no start when that is hidden.
 */
export function followed(s: GameState, vis: ArrayLike<number>, a: Extract<Action, { type: 'move' | 'build' }>): { at: Tile; from: Tile | null } | null {
  const seen = (t: readonly [number, number] | undefined): t is [number, number] => !!t && !!vis[tileIndex(s, t[0], t[1])];
  const u = a.type === 'move' ? unitById(s, a.unit) : undefined;
  const end = a.type === 'build' ? ([a.x, a.y] as const) : (a.path.at(-1) ?? (u && ([u.x, u.y] as const)));
  if (!seen(end)) return null;
  const start = a.type === 'move' ? a.path[0] : undefined;
  return { at: [end[0], end[1]], from: seen(start) ? [start[0], start[1]] : null };
}
