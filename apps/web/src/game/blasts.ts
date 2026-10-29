import type { GameEvent, GameState, StructureType, TileState, Unit, UnitTypeId } from '@awm/engine';

/** What blows up on a tile: a destroyed unit, a hit or destroyed structure, a hit pipe seam. */
export type BlastCause =
  | { kind: 'unit'; type: UnitTypeId; army: string }
  | { kind: 'structure'; type: StructureType; destroyed: boolean }
  | { kind: 'seam' };

export interface Blast {
  x: number;
  y: number;
  cause: BlastCause;
  /** The destroyed unit as it stood (drawn until its explosion starts), when it did not move first. */
  unit: Unit | null;
}

/** What the viewer sees of the board: their team and the tiles in sight. */
export interface Sight {
  team: number;
  vis: ArrayLike<boolean | number>;
}

/**
 * The explosions an action shows on the map (Dual Strike's tile effects): units destroyed out of
 * the battle screen (`shown` holds the units it plays), structures hit or destroyed, pipe seams
 * hit. `s` is the state after the action; `before` and `tiles` hold the units and tiles before it.
 * Only what the viewer can see: their own units, or a tile in sight.
 */
export function mapBlasts(
  events: readonly GameEvent[],
  s: GameState,
  before: ReadonlyMap<number, Unit>,
  tiles: readonly TileState[],
  shown: ReadonlySet<number>,
  sight: Sight,
): Blast[] {
  const blasts: Blast[] = [];
  const seen = (x: number, y: number) => !!sight.vis[y * s.width + x];
  for (const e of events) {
    if (e.type === 'destroyed') {
      const u = before.get(e.unit);
      if (!u || u.carriedBy !== null || shown.has(e.unit)) continue;
      const moved = events.find((m): m is Extract<GameEvent, { type: 'moved' }> => m.type === 'moved' && m.unit === e.unit);
      const [x, y] = moved?.path.at(-1) ?? [u.x, u.y];
      if (s.players[u.owner]?.team !== sight.team && !seen(x, y)) continue;
      const army = s.players[u.owner]?.army ?? '';
      blasts.push({ x, y, cause: { kind: 'unit', type: u.type, army }, unit: moved?.path.length ? null : u });
    } else if (e.type === 'structureHit' || e.type === 'structureDestroyed') {
      const st = s.structures.find((o) => o.id === e.structure);
      // A destroyed structure has a hit too: only its destruction shows.
      if (!st || (e.type === 'structureHit' && e.hp <= 0)) continue;
      // `MapObject_GetTargetTile`: the structure's bottom middle tile.
      const x = st.x + Math.floor(st.width / 2);
      const y = st.y + st.height - 1;
      if (seen(x, y)) blasts.push({ x, y, cause: { kind: 'structure', type: st.type, destroyed: e.type === 'structureDestroyed' }, unit: null });
    }
  }
  // A pipe seam's hits leave no event: its HP went down (`MapHitTask_ShowResult`, `PipeSeam_Break`).
  tiles.forEach((was, i) => {
    const now = s.tiles[i];
    if (was.terrain !== 'pipeSeam' || !now || now.hp >= was.hp) return;
    const x = i % s.width;
    const y = Math.floor(i / s.width);
    if (seen(x, y)) blasts.push({ x, y, cause: { kind: 'seam' }, unit: null });
  });
  return blasts;
}
