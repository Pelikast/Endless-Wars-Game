import type { WalkHeading } from '@awm/rom';

/**
 * Which way the games turn a unit on the map, by player slot: the fallback of `armySides`, which
 * makes each army look towards its opponents. The three games draw every unit facing left and turn round
 * those of the first and third players: Dual Strike `Map3d_DrawUnit` (sturmds) mirrors the units
 * of player slots 0 and 128, Advance Wars 2 `sub_0802B91C` takes its OAM template by player from
 * 0x0849A218 / 0x0849A22C (players 1 and 3 with the horizontal flip), Advance Wars 1 has the same
 * left-facing sheet.
 */
export function facesRight(player: number): boolean {
  return player === 0 || player === 2;
}

/** Heading of a step between neighbouring tiles (Dual Strike's walking directions). */
export function headingOf(dx: number, dy: number): WalkHeading {
  if (dx < 0) return 'left';
  if (dx > 0) return 'right';
  return dy > 0 ? 'down' : 'up';
}

/** Heading of a unit at rest: the way it faces on the map (UnitShowTask_Spawn starts on it too). */
export function restingHeading(right: boolean): WalkHeading {
  return right ? 'right' : 'left';
}

/** Heading of the last step of `path`, walked from `from` (not in it), or null when it has none. */
export function lastHeading(from: readonly [number, number], path: readonly (readonly [number, number])[]): WalkHeading | null {
  const to = path[path.length - 1];
  const before = path[path.length - 2] ?? from;
  return to ? headingOf(to[0] - before[0], to[1] - before[1]) : null;
}

/**
 * The side (true: right) a unit without walking drawings looks to once it has walked the first
 * `steps` steps of `points` (its tile first): that of the last horizontal one, else `resting`.
 * The fallback of the built-in drawings and of kits read before the walking ones: the units face
 * their step as AW1's and AW2's do, keeping their side on a vertical one.
 */
export function sideAlong(points: readonly (readonly [number, number])[], steps: number, resting: boolean): boolean {
  for (let i = Math.min(steps, points.length - 1); i > 0; i--) {
    const dx = (points[i]?.[0] ?? 0) - (points[i - 1]?.[0] ?? 0);
    if (dx) return dx > 0;
  }
  return resting;
}
