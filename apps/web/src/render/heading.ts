import type { WalkHeading } from '@awm/rom';

/**
 * Which way a unit looks on the map. The three games draw every unit facing left and turn round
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
export function restingHeading(player: number): WalkHeading {
  return facesRight(player) ? 'right' : 'left';
}
