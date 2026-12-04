import { MathUtils, Raycaster, Vector2, Vector3, type Camera, type PerspectiveCamera } from 'three';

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
/**
 * Where the HD-2D board starts and where a double tap on its orb goes back to: the top view,
 * straight down, the classic board's view of the map. There the board is the classic board's
 * picture pixel for pixel (`topness`): the same scale and place, and next to no perspective.
 */
export const TOP = 90;
/** The field of view straight down (degrees): from this far, a tile on the relief or on a card is as big as one on the ground. */
const TOP_FOV = 1;
/** The tilt (degrees) from which the view turns into the classic board's as it rises to the top view. */
const TOP_FROM = 70;

/**
 * How much of the top view a tilt of `pitch` (radians) is: 0 up to `TOP_FROM`, 1 straight down,
 * smoothly between. The lens narrows (from far away, as a dolly zoom) and the framing becomes the
 * classic board's as it does.
 */
export function topness(pitch: number): number {
  const t = Math.min(1, Math.max(0, (MathUtils.radToDeg(pitch) - TOP_FROM) / (TOP - TOP_FROM)));
  return t * t * (3 - 2 * t);
}

/** The field of view (degrees) at a tilt of `pitch` (radians): the long lens, narrowing towards the top view. */
export const fovFor = (pitch: number) => FOV * (TOP_FOV / FOV) ** topness(pitch);
/**
 * The camera's tilts (degrees): from just above the table, the board's thickness and relief
 * seen from the side, to straight down. Never lower: the table hides nothing under it, and a lens
 * this long would see the board only as a line.
 */
export const FREE_LOWEST = 10;
export const FREE_HIGHEST = 90;
/** How high above the ground the camera stands at least (tiles): over the peaks wherever it looks from. */
const LOWEST_EYE = 3.5;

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
  /** `Camera.cornerReach`: how far past the screen's right edge a board wider than the screen may be pulled. */
  cornerReach: number;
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
/** The flat board's margin round the map when it is bigger than the screen (tiles; `Camera.keepBoard`). */
const TOP_MARGIN = 1;
/** Depth of the board's block under its ground (tiles; `terrain.ts`): its front side shows below the board. */
const BLOCK_DEPTH = 1.1;

/** Screen row (CSS px) of the middle of the board's free area, between the interface's bars. */
const freeMiddle = (v: FlatView) => (v.insetTop + v.viewH - v.insetBottom) / 2;

/**
 * The pose matching the flat view: it looks at the ground point the flat board shows in the
 * middle of its free area, a tile as wide times the same fit at every zoom (`CLOSER`), so pans,
 * zooms and follows keep matching. Kept on the board: centred along an axis the screen holds
 * whole, else stopped at the board's edges so a close view fills the screen.
 * The board is fitted and kept on the screen as turned: seen from its side or a corner, it is as
 * wide as its turned outline, and its near edge, nearer the lens, wider still.
 */
export function poseFor(v: FlatView, yaw: number, pitch: number, out: Pose = { tx: 0, tz: 0, scale: 1, yaw: 0, pitch: 0 }): Pose {
  const sin = Math.sin(pitch);
  const cos = Math.cos(pitch);
  // The screen's axes on the ground: across (right) and down the screen (towards the camera).
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const deep = v.mapW * Math.abs(s) + v.mapH * Math.abs(c);
  // The near edge's breadth as the target's would be: the lens stands `lens / scale` tiles away, the edge `deep / 2 * cos` nearer.
  const lens = v.viewH / (2 * Math.tan(MathUtils.degToRad(fovFor(pitch) / 2)));
  const wide = v.mapW * Math.abs(c) + v.mapH * Math.abs(s) + ((deep / 2) * cos * FIT_WIDTH * v.viewW) / lens;
  const freeH = v.viewH - v.insetTop - v.insetBottom;
  const tall = deep * sin + (BLOCK_DEPTH + PEAKS) * cos;
  // Straight down, the flat board's own scale (`topness`).
  const top = topness(pitch);
  const fitted = Math.min(CLOSER, (FIT_WIDTH * v.viewW) / (wide * v.fitTile), (FIT_HEIGHT * freeH) / (tall * v.fitTile));
  out.scale = v.tile * (fitted + (1 - fitted) * top);
  out.yaw = yaw;
  out.pitch = pitch;
  // The target and the board's corners along those axes.
  const tx = (v.viewW / 2 - v.x) / v.tile;
  const tz = (freeMiddle(v) - v.y) / v.tile;
  const [left, right] = span(c, -s, v.mapW, v.mapH);
  const [back, front] = span(s, c, v.mapW, v.mapH);
  const half = v.viewW / 2 / out.scale;
  // Straight down, the flat board's own bounds: a tile of margin round the board (`Camera.keepBoard`), no more table.
  const flat = TOP_MARGIN * top;
  const leftmost = left + half - flat;
  const rightmost = right - half + flat;
  // A board the screen holds whole stays in its middle; a wider one comes out from under the corner's controls.
  const across = keep(tx * c - tz * s, leftmost, leftmost > rightmost ? rightmost : rightmost + v.cornerReach / out.scale);
  // Ground rows the free area (between the interface's bars) shows above and below the target (a long lens: nearly as if parallel).
  const mid = freeMiddle(v);
  const up = (mid - v.insetTop) / out.scale / sin;
  const down = (v.viewH - v.insetBottom - mid) / out.scale / sin;
  const tilted = 1 - top;
  const along = keep(tx * s + tz * c, back + up - BACK_MARGIN * tilted - flat, front + (BLOCK_DEPTH / Math.tan(pitch) + FRONT_MARGIN) * tilted + flat - down);
  out.tx = across * c + along * s;
  out.tz = -across * s + along * c;
  return out;
}

/** The least and greatest of `ax * x + az * z` over the corners of a `w` x `h` board. */
function span(ax: number, az: number, w: number, h: number): [number, number] {
  const values = [0, ax * w, az * h, ax * w + az * h];
  return [Math.min(...values), Math.max(...values)];
}

/** `value` within [lo, hi], or their middle when the range is empty (the board fits that way). */
const keep = (value: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, value)));

/** How far from its target the camera stands for `pose` on a `viewH` pixels tall screen: a tile there spans `pose.scale` pixels. */
export const distanceFor = (pose: Pose, viewH: number) => viewH / (2 * Math.tan(MathUtils.degToRad(fovFor(pose.pitch) / 2)) * pose.scale);

/** Puts `camera` at `pose`, its target shown in the middle of the free area of a `v.viewW` x `v.viewH` screen. */
export function placeCamera(camera: PerspectiveCamera, pose: Pose, v: FlatView): void {
  const d = distanceFor(pose, v.viewH);
  aimCamera(camera, pose.tx, pose.tz, pose.yaw, pose.pitch, d);
  camera.fov = fovFor(pose.pitch);
  camera.aspect = v.viewW / v.viewH;
  // Room for the whole board in front of the target, and for the table under the screen's bottom edge.
  camera.near = Math.max(1, Math.min(d - Math.max(30, Math.hypot(v.mapW, v.mapH) / 2 + 4), nearTable(pose.pitch, d)));
  camera.far = d + 80;
  // A window of the full view shifted so the target sits in the middle of the free area.
  camera.setViewOffset(v.viewW, v.viewH, 0, v.viewH / 2 - freeMiddle(v), v.viewW, v.viewH);
  camera.updateMatrixWorld();
}

/**
 * The farthest the near plane may stand (tiles) for the table to reach the screen's bottom edge:
 * the camera, low and far, looks down on the table close in front of it (with a margin for
 * the view's offset between the interface's bars).
 */
function nearTable(pitch: number, distance: number): number {
  const lens = MathUtils.degToRad(fovFor(pitch));
  return ((Math.sin(pitch) * distance + BLOCK_DEPTH) / Math.sin(Math.min(Math.PI / 2, pitch + lens))) * Math.cos(lens) * 0.9;
}

/**
 * Stands `camera` `distance` from ground point (x, z), turned by `yaw` (0: from the south) and
 * tilted by `pitch` above the ground, looking at it; the screen's up is square to the view, so it
 * stays defined looking straight down.
 */
export function aimCamera(camera: Camera, x: number, z: number, yaw: number, pitch: number, distance: number): void {
  const flat = Math.cos(pitch) * distance;
  const [sinYaw, cosYaw, sinPitch] = [Math.sin(yaw), Math.cos(yaw), Math.sin(pitch)];
  camera.position.set(x + sinYaw * flat, sinPitch * distance, z + cosYaw * flat);
  camera.up.set(-sinYaw * sinPitch, Math.cos(pitch), -cosYaw * sinPitch);
  camera.lookAt(x, 0, z);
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

/** The lowest tilt (radians) at `distance` tiles from its target: standing over the peaks when it films from close. */
export const lowestPitch = (distance: number) => Math.max(MathUtils.degToRad(FREE_LOWEST), Math.asin(Math.min(1, LOWEST_EYE / distance)));

/**
 * How far to move the target (x, z tiles) so tile (tx, tz) and `margin` tiles around it show in
 * the free area of the view `pose` films (on a `v` screen), turned as it is; [0, 0] when it shows.
 */
export function followShift(pose: Pose, v: FlatView, tx: number, tz: number, margin: number): [number, number] {
  const c = Math.cos(pose.yaw);
  const s = Math.sin(pose.yaw);
  const dx = tx + 0.5 - pose.tx;
  const dz = tz + 0.5 - pose.tz;
  const sin = Math.sin(pose.pitch);
  const reach = margin + 0.5;
  const half = v.viewW / 2 / pose.scale - reach;
  const mid = freeMiddle(v);
  const up = (mid - v.insetTop) / pose.scale / sin - reach;
  const down = (v.viewH - v.insetBottom - mid) / pose.scale / sin - reach;
  const across = outside(dx * c - dz * s, -half, half);
  const along = outside(dx * s + dz * c, -up, down);
  return [across * c + along * s, -across * s + along * c];
}

/** How far `value` lies past [lo, hi] (negative below), 0 within; the middle of an empty range. */
const outside = (value: number, lo: number, hi: number) => (lo > hi ? value - (lo + hi) / 2 : value < lo ? value - lo : value > hi ? value - hi : 0);
