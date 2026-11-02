import { Vector3, type Camera } from 'three';

/**
 * What the scenery hides, pure: a box of scenery hides a unit, the cursor or a marked tile when
 * it covers enough of it on the screen and stands in front of it. Works on the camera's
 * projection (column-major 4 x 4, as three.js keeps it): a box's corners give its rectangle on the
 * screen (exact for a box in front of the camera, as the board always is).
 */

const point = new Vector3();

/**
 * The rectangle (normalized device coordinates) of a panel facing `camera` (`billboard.ts`),
 * standing on (x, y, z), `width` x `height` tiles; `near` and `far`: its foot's depth.
 */
export function panelBox(camera: Camera, x: number, y: number, z: number, width: number, height: number, out: ScreenBox): ScreenBox {
  // Its size on the screen per tile, at its distance (the projection's scale over its depth).
  const away = -point.set(x, y, z).applyMatrix4(camera.matrixWorldInverse).z;
  const p = point.set(x, y, z).project(camera);
  const m = camera.projectionMatrix.elements;
  const half = (width * m[0]!) / away / 2;
  out.x0 = p.x - half;
  out.x1 = p.x + half;
  out.y0 = p.y;
  out.y1 = p.y + (height * m[5]!) / away;
  out.near = out.far = p.z * 0.5 + 0.5;
  return out;
}

/** A rectangle on the screen (normalized device coordinates) and its depths there (0 near, 1 far: the depth buffer's). */
export interface ScreenBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  near: number;
  far: number;
}

export const screenBox = (): ScreenBox => ({ x0: 0, y0: 0, x1: 0, y1: 0, near: 0, far: 0 });

/** Projects the world box [x0, x1] x [y0, y1] x [z0, z1] with `m` into `out`. */
export function projectBox(m: ArrayLike<number>, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, out: ScreenBox): ScreenBox {
  out.x0 = out.y0 = out.near = Infinity;
  out.x1 = out.y1 = out.far = -Infinity;
  for (let k = 0; k < 8; k++) {
    const x = k & 1 ? x1 : x0;
    const y = k & 2 ? y1 : y0;
    const z = k & 4 ? z1 : z0;
    const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
    const sx = (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / w;
    const sy = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / w;
    const sz = ((m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) / w) * 0.5 + 0.5;
    out.x0 = Math.min(out.x0, sx);
    out.x1 = Math.max(out.x1, sx);
    out.y0 = Math.min(out.y0, sy);
    out.y1 = Math.max(out.y1, sy);
    out.near = Math.min(out.near, sz);
    out.far = Math.max(out.far, sz);
  }
  return out;
}

/** Whether `cover` hides more than `share` of `target`'s rectangle, standing in front of it (nearer than its depth `depth`). */
function hides(cover: ScreenBox, target: ScreenBox, depth: number, share: number): boolean {
  if (cover.near >= depth) return false;
  const w = Math.min(cover.x1, target.x1) - Math.max(cover.x0, target.x0);
  const h = Math.min(cover.y1, target.y1) - Math.max(cover.y0, target.y0);
  if (w <= 0 || h <= 0) return false;
  const area = (target.x1 - target.x0) * (target.y1 - target.y0);
  return area > 0 && (w * h) / area > share;
}

/** What must stay in sight this frame: rectangles on the screen, their depths, their tiles, how much of each may be covered. */
export class Watched {
  private readonly boxes: ScreenBox[] = [];
  private readonly depths: number[] = [];
  private readonly tiles: number[] = [];
  private readonly shares: number[] = [];
  private count = 0;

  begin(): void {
    this.count = 0;
  }

  /** A box to keep in sight, at depth `depth`, on `tile` (-1: none), hidden past `share` of it: returned for the caller to fill. */
  add(depth: number, tile: number, share: number): ScreenBox {
    const k = this.count++;
    this.depths[k] = depth;
    this.tiles[k] = tile;
    this.shares[k] = share;
    return (this.boxes[k] ??= screenBox());
  }

  /** Whether `cover`, the scenery standing on `tile`, hides any of them (a tile's own scenery does not hide it: it is what stands there). */
  hiddenBy(cover: ScreenBox, tile: number): boolean {
    for (let k = 0; k < this.count; k++) {
      if (this.tiles[k] === tile) continue;
      if (hides(cover, this.boxes[k]!, this.depths[k]!, this.shares[k]!)) return true;
    }
    return false;
  }
}
