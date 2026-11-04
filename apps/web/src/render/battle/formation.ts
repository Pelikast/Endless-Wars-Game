import { battleAir, battleFrameBounds, battleSea, type BattleKit } from '@awm/rom';
import type { Rail } from './background.js';
import type { Side } from './parts.js';
import { AIR_GROUND, DEPTH_Y, depthScale, FLOOR_ROWS, GROUND, HORIZON } from './screen.js';

/** Where a side's formation stands on the battle screen: its spacing, its place in its half, a Piperunner's rail. */

/** Where a large flying figure's drawing is centred up in the sky, and the widest a formation may be in its half. */
const AIR_CENTRE = 66;
const SINGLE_WIDTH = 116;
/** How far an attacker that advances moves towards the middle before firing. */
export const ADVANCE = 16;
/** Width of a Piperunner's rail under the figure, for the figure's width. */
const RAIL_WIDTH = 1;

/**
 * Places the formation: its drawings (all five places, idle frames) centred in their half of
 * the screen once it has advanced (so it starts further out, `advances`); a large figure wider
 * than its half shows its front whole and runs off the outer edge, a flying one stands up in the
 * sky, one on land notes how far its drawing reaches below its foot (`sink`).
 */
export function centre(kit: BattleKit, side: Side, advances: boolean): void {
  let near = Infinity;
  let far = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (let pass = 0; pass < 4; pass++) {
    near = Infinity;
    far = -Infinity;
    bounds(kit, side, (n, f, t, b) => {
      near = Math.min(near, n);
      far = Math.max(far, f);
      top = Math.min(top, t);
      bottom = Math.max(bottom, b);
    });
    // A large figure keeps its size (it overflows at the back); five figures stand closer together.
    if (far - near <= SINGLE_WIDTH || !Number.isFinite(near) || side.unit.single) break;
    side.spread = Math.max(0.4, side.spread - (far - near - SINGLE_WIDTH) / 64);
    top = Infinity;
    bottom = -Infinity;
  }
  if (!Number.isFinite(near)) return;
  // Centred in its half; one wider than its half shows its whole front near the middle, its back runs off the outer edge.
  const centred = 64 - (near + far) / 2;
  side.offset = (far - near > 124 ? 7 - near : centred) + (advances ? ADVANCE : 0);
  side.reach = side.offset + far;
  if (side.unit.single && battleAir(side.spec.type)) side.lift = AIR_CENTRE - (AIR_GROUND + (top + bottom) / 2);
  // A ship's hull and wake are drawn below its foot on purpose: the sea takes them.
  else if (side.unit.single && !battleSea(side.spec.type)) side.sink = Math.max(0, bottom);
}

/** Extent of each place's idle drawing: distances from the middle, heights from the foot. */
function bounds(kit: BattleKit, side: Side, out: (near: number, far: number, top: number, bottom: number) => void): void {
  for (const [x, y, z] of side.unit.cells) {
    const scale = side.unit.single ? side.unit.scale : depthScale(z);
    for (const l of side.layers) {
      const sp = l.sprites[side.spec.army] ?? l.sprites[0];
      const sprite = sp === null || sp === undefined ? null : kit.sprites[sp];
      const frame = (sprite?.scripts[l.idle]?.[0] ?? 0) >> 8;
      const cellsOf = sprite?.frames[frame];
      if (!cellsOf?.length) continue;
      const [left, t, right, b] = battleFrameBounds(cellsOf);
      const d = x * (side.unit.single ? 1 : side.spread);
      out(d + left * scale, d + right * scale, y + t * scale, y + b * scale);
    }
  }
}

/** A Piperunner's rail runs along the floor in depth, under the figure's base (`Battle_DrawSideGround`). */
export function railOf(kit: BattleKit, side: Side): Rail | null {
  if (!kit.pipe || side.spec.type !== 'piperunner' || battleAir(side.spec.type)) return null;
  let [near, far, bottom] = [Infinity, -Infinity, -Infinity];
  bounds(kit, side, (n, f, _t, b) => {
    [near, far, bottom] = [Math.min(near, n), Math.max(far, f), Math.max(bottom, b)];
  });
  const z = side.unit.cells[0]?.[2] ?? 0;
  const depth = FLOOR_ROWS / Math.max(1, GROUND + z * DEPTH_Y + bottom - HORIZON);
  const width = (far - near) * RAIL_WIDTH;
  return width > 0 ? { from: (side.offset + (near + far - width) / 2) * depth, width: width * depth } : null;
}
