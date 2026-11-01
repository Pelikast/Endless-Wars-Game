import { MathUtils, Raycaster, Vector2, Vector3, type PerspectiveCamera } from 'three';

/**
 * The diorama's camera, pure: where it stands for the flat board's camera (the same pan and zoom,
 * so every gesture, follow and fit keeps working), and which tile is under a point of the screen
 * (a ray cast on the ground and the scenery standing on it). World units are tiles: x runs east,
 * z south, y up. The lens is long (a narrow field, from far away), as one photographs a model:
 * far tiles stay nearly as big as near ones and keep their pixels, while the relief, the board's
 * thick sides and the table still read in perspective.
 */

/** Vertical field of view (degrees). */
export const FOV = 16;
/** The tilts offered (degrees above the ground): a model seen from the side, the balance, a plunging view. */
export const ANGLES = { model: 45, balanced: 54, plunge: 65 } as const;
export type Angle = keyof typeof ANGLES;
/** The tactical view: nearly straight down (not quite: the view keeps its north). */
export const TACTICAL = 88;
/** How far the view may turn either way (degrees). */
export const MAX_YAW = 30;

/** The flat board's camera as the diorama reads it (CSS pixels; `x`, `y`: the map's top-left corner). */
export interface FlatView {
  x: number;
  y: number;
  /** CSS pixels per tile, now and when the flat board shows the whole map (`Camera.fit`). */
  tile: number;
  fitTile: number;
  viewW: number;
  viewH: number;
  insetTop: number;
  insetBottom: number;
  /** The map's size in tiles. */
  mapW: number;
  mapH: number;
}

/** Where the camera looks: a ground point (tiles), CSS pixels per tile there, its turn and tilt (radians). */
export interface Pose {
  tx: number;
  tz: number;
  scale: number;
  yaw: number;
  pitch: number;
}

/**
 * How the diorama's whole-map view compares with the flat board's: closer by up to `CLOSER` (the
 * tilted board is shorter than the flat one: its block, its sides and the table fill the room,
 * like a model photographed), as long as the board, its front side and its peaks fit the free
 * height and its width takes at most `FIT_WIDTH` of the screen (the turned, swaying board keeps
 * its edges in view; on a phone upright, smaller than the flat board).
 */
const CLOSER = 1.25;
const FIT_WIDTH = 0.94;
const FIT_HEIGHT = 0.96;
/** Height of the tallest scenery (tiles): the far row's peaks must stay on the screen too. */
const PEAKS = 1.4;
/** How much of the table may show beyond the board's back edge and below its front side when it is bigger than the screen (tiles). */
const BACK_MARGIN = 0.2;
const FRONT_MARGIN = 0.25;
/** Depth of the board's block under its ground (tiles; `terrain.ts`): its front side shows below the board. */
const BLOCK_DEPTH = 1.1;

/** Screen row (CSS px) of the middle of the board's free area, between the interface's bars. */
const freeMiddle = (v: FlatView) => (v.insetTop + v.viewH - v.insetBottom) / 2;

/**
 * The pose matching the flat view: it looks at the ground point the flat board shows in the
 * middle of its free area, a tile as wide times the same fit at every zoom (`CLOSER`), so pans,
 * zooms and follows keep matching. Kept on the board: centred along an axis the screen holds
 * whole, else stopped at the board's edges so a close view fills the screen.
 */
export function poseFor(v: FlatView, yaw: number, pitch: number, out: Pose = { tx: 0, tz: 0, scale: 1, yaw: 0, pitch: 0 }): Pose {
  const sin = Math.sin(pitch);
  const cos = Math.cos(pitch);
  const freeH = v.viewH - v.insetTop - v.insetBottom;
  const tall = v.mapH * sin + (BLOCK_DEPTH + PEAKS) * cos;
  out.scale = v.tile * Math.min(CLOSER, (FIT_WIDTH * v.viewW) / (v.mapW * v.fitTile), (FIT_HEIGHT * freeH) / (tall * v.fitTile));
  out.yaw = yaw;
  out.pitch = pitch;
  const half = v.viewW / 2 / out.scale;
  out.tx = keep((v.viewW / 2 - v.x) / v.tile, half, v.mapW - half);
  // Ground rows the free area (between the interface's bars) shows above and below the target (a long lens: nearly as if parallel).
  const mid = freeMiddle(v);
  const up = (mid - v.insetTop) / out.scale / sin;
  const down = (v.viewH - v.insetBottom - mid) / out.scale / sin;
  out.tz = keep((mid - v.y) / v.tile, up - BACK_MARGIN, v.mapH + BLOCK_DEPTH / Math.tan(pitch) + FRONT_MARGIN - down);
  return out;
}

/** `value` within [lo, hi], or their middle when the range is empty (the board fits that way). */
const keep = (value: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, value)));

/** How far from its target the camera stands for `pose` on a `viewH` pixels tall screen: a tile there spans `pose.scale` pixels. */
export const distanceFor = (pose: Pose, viewH: number) => viewH / (2 * Math.tan(MathUtils.degToRad(FOV / 2)) * pose.scale);

/** Puts `camera` at `pose`, its target shown in the middle of the free area of a `v.viewW` x `v.viewH` screen. */
export function placeCamera(camera: PerspectiveCamera, pose: Pose, v: FlatView): void {
  const d = distanceFor(pose, v.viewH);
  const flat = Math.cos(pose.pitch) * d;
  camera.position.set(pose.tx + Math.sin(pose.yaw) * flat, Math.sin(pose.pitch) * d, pose.tz + Math.cos(pose.yaw) * flat);
  camera.up.set(0, 1, 0);
  camera.lookAt(pose.tx, 0, pose.tz);
  camera.fov = FOV;
  camera.aspect = v.viewW / v.viewH;
  camera.near = Math.max(1, d - 30);
  camera.far = d + 80;
  // A window of the full view shifted so the target sits in the middle of the free area.
  camera.setViewOffset(v.viewW, v.viewH, 0, v.viewH / 2 - freeMiddle(v), v.viewW, v.viewH);
  camera.updateMatrixWorld();
}

const ray = new Raycaster();
const ndc = new Vector2();
const at = new Vector3();

/** Casts the ray of screen point (sx, sy) (CSS px of a `viewW` x `viewH` view): its origin and direction, in `ray.ray`. */
function cast(camera: PerspectiveCamera, viewW: number, viewH: number, sx: number, sy: number): Raycaster['ray'] {
  ndc.set((sx / viewW) * 2 - 1, 1 - (sy / viewH) * 2);
  ray.setFromCamera(ndc, camera);
  return ray.ray;
}

/** The ground point (x, z) in tiles under screen point (sx, sy) (CSS px), at height `y`; null when the ray misses. */
export function groundAt(camera: PerspectiveCamera, viewW: number, viewH: number, sx: number, sy: number, y = 0): [number, number] | null {
  const r = cast(camera, viewW, viewH, sx, sy);
  if (Math.abs(r.direction.y) < 1e-6) return null;
  const t = (y - r.origin.y) / r.direction.y;
  if (t < 0) return null;
  r.at(t, at);
  return [at.x, at.z];
}

/** The tile at ground point (x, z), or null off a `mapW` x `mapH` map. */
export function tileAt(x: number, z: number, mapW: number, mapH: number): [number, number] | null {
  const tx = Math.floor(x);
  const ty = Math.floor(z);
  return tx >= 0 && ty >= 0 && tx < mapW && ty < mapH ? [tx, ty] : null;
}

/** Highest and lowest things on a board (tiles): the scenery's tops, the sea floor. */
const PICK_TOP = 2;
const PICK_FLOOR = -0.6;
/** Steps of the walk down the ray, per tile it crosses (the drawings' pixels: 16 per tile). */
const PICK_STEPS = 16;

/**
 * The tile under screen point (sx, sy) (CSS px): the first one along its ray whose surface
 * (`surface(x, z)`: the top of the ground or the scenery standing there, tiles) the ray goes
 * under, so a tap on a mountain's peak finds the mountain's tile. Null off the map.
 */
export function pickTile(camera: PerspectiveCamera, viewW: number, viewH: number, sx: number, sy: number, mapW: number, mapH: number, surface: (x: number, z: number) => number): [number, number] | null {
  const r = cast(camera, viewW, viewH, sx, sy);
  const d = r.direction;
  if (d.y >= -1e-6) return null;
  const t0 = (PICK_TOP - r.origin.y) / d.y;
  const t1 = (PICK_FLOOR - r.origin.y) / d.y;
  const run = Math.hypot(d.x, d.z) * (t1 - t0);
  const steps = Math.ceil(Math.max(run, PICK_TOP - PICK_FLOOR) * PICK_STEPS);
  for (let k = 0; k <= steps; k++) {
    r.at(t0 + ((t1 - t0) * k) / steps, at);
    const tile = tileAt(at.x, at.z, mapW, mapH);
    if (tile && at.y <= surface(at.x, at.z)) return tile;
  }
  return null;
}

/**
 * A drag of (dx, dy) screen pixels as a pan of the flat camera (`tile` CSS pixels per tile): turned
 * with the view, and stretched in depth where the tilted ground is foreshortened, so the ground
 * follows the finger.
 */
export function panFor(dx: number, dy: number, pose: Pose, tile: number): [number, number] {
  const k = tile / pose.scale;
  const across = dx * k;
  const deep = (dy * k) / Math.sin(pose.pitch);
  const c = Math.cos(pose.yaw);
  const s = Math.sin(pose.yaw);
  return [across * c + deep * s, -across * s + deep * c];
}

/** Degrees the view straightens while a unit's moves or targets show. */
const SELECT_LIFT = 6;

/** The tilt (radians) for the angle chosen, the tactical view, or a unit selected (the view straightens a little to show its reach). */
export function pitchFor(angle: Angle, tactical: boolean, selecting: boolean): number {
  return MathUtils.degToRad(tactical ? TACTICAL : Math.min(TACTICAL, ANGLES[angle] + (selecting ? SELECT_LIFT : 0)));
}
