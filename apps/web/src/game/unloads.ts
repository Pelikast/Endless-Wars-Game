import type { GameEvent, GameState, Unit } from '@awm/engine';

/** A unit dropped by its transport: it steps out from the transport's tile once the transport has arrived. */
export interface Drop {
  unit: number;
  path: [number, number][];
  /** Tiles the transport moves first. */
  wait: number;
}

/** The units an action dropped (an Unload leaves no event of its own: they were aboard before and are not now). */
export function drops(events: readonly GameEvent[], s: GameState, before: ReadonlyMap<number, Unit>): Drop[] {
  const out: Drop[] = [];
  for (const u of s.units) {
    const was = before.get(u.id);
    if (!was || was.carriedBy === null || u.carriedBy !== null) continue;
    const transport = s.units.find((t) => t.id === was.carriedBy);
    if (!transport) continue;
    const moved = events.find((e): e is Extract<GameEvent, { type: 'moved' }> => e.type === 'moved' && e.unit === transport.id);
    out.push({ unit: u.id, path: [[transport.x, transport.y], [u.x, u.y]], wait: moved?.path.length ?? 0 });
  }
  return out;
}
