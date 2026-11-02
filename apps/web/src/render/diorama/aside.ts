import type { VoxelKind } from './voxels.js';

/**
 * How the scenery of a tile makes room for the unit standing on it, pure. A unit's panel faces
 * the camera and covers its whole tile: seen from above (the view the board starts in) the volume
 * of its own tile lies entirely under it, and a unit in a wood or on a mountain stood on what
 * looked like a plain. The flat board shows the terrain because its drawings are taller than a
 * tile and peek out behind the unit; here the scenery steps aside instead, as in HD-2D tactics
 * games where a unit stands among the trees or on the slope below a summit: a wood's two trees part
 * to either side of the unit (each to its own side of the screen, swapping sides when the units
 * turn round) and step back a little; a mountain or a building steps back, away from the camera,
 * so its summit or roof rises behind the unit. Never faded: the unit's own terrain stays in sight.
 */

/** Milliseconds for the scenery to step aside when a unit arrives (most of the way), or back when it leaves. */
const ASIDE_MS = 120;
/**
 * How far each kind steps aside (tiles): a wood's trees to the sides, past the tile's edges by
 * about a quarter of a tile (a unit's panel is as wide as its tile: what shows of them is what
 * reaches past it), and back; a mountain's summit and a building's roof back past the top of the
 * unit's panel, the most the drawings of the flat board peek out behind a unit (3 to 5 of 16 pixels).
 */
const SIDEWAYS: Record<VoxelKind, number> = { wood: 0.34, mountain: 0, building: 0 };
const BACK: Record<VoxelKind, number> = { wood: 0.32, mountain: 0.55, building: 0.45 };

/** `part` (0: in place, 1: aside) eased over `dt` ms towards `goal`. */
export function easeAside(part: number, goal: number, dt: number): number {
  const next = part + (goal - part) * (1 - Math.exp(-dt / ASIDE_MS));
  return Math.abs(goal - next) < 0.002 ? goal : next;
}

/**
 * Where a piece of `kind` scenery stands when it is `part` of the way aside (x, z tiles from its
 * place, into `out`): `piece` -1 for a wood's west tree, 1 for its east one, 0 for a whole volume;
 * the camera turned by `yaw` (0: from the south); `turn` the units' facing on that tile (1 as on
 * the flat board, -1 turned round, between the two while they turn: `Facing.width`), which keeps
 * each tree on its own side of the screen and swaps them along with the units' turn.
 */
export function asideOffset(kind: VoxelKind, piece: -1 | 0 | 1, part: number, yaw: number, turn: number, out: [number, number]): [number, number] {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  // The screen's right on the ground is (cos, -sin); away from the camera, (-sin, -cos).
  const side = piece * turn * SIDEWAYS[kind] * part;
  const back = BACK[kind] * part;
  out[0] = side * c - back * s;
  out[1] = -side * s - back * c;
  return out;
}

/**
 * How far above its foot a unit standing among its wood's parted trees takes its depth
 * (`billboard.ts`), when they are `parted` (0 to 1) and it would otherwise take `raise`: a little,
 * not over all the scenery, so the trees are in front of it where they really stand in front (their
 * crowns over its edges seen from above, beside it seen from the side) and it stands among them.
 */
const AMONG_TREES = 0.3;

export const raiseAmongTrees = (raise: number, parted: number): number => raise + (AMONG_TREES - raise) * parted;
