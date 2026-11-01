import { MathUtils, Raycaster, Vector2, Vector3, type OrthographicCamera } from 'three';

/**
 * The diorama's camera, pure: where it stands for the flat board's camera (the same pan and zoom,
 * so every gesture, follow and fit keeps working), and which tile is under a point of the screen
 * (a ray cast on the ground and the scenery standing on it). World units are tiles: x runs east,
 * z south, y up. The camera is orthographic, as the tactics games in HD-2D film their boards: a
 * far tile is as big as a near one, and a tile spans as many pixels as on the flat board, so the
 * drawings keep the flat board's whole multiples of their pixels.
 */

/** The tilts offered (degrees above the ground): a model seen from the side, the balance, a plunging view. */
export const ANGLES = { model: 55, balanced: 62, plunge: 72 } as const;
export type Angle = keyof typeof ANGLES;
/** The tactical view: nearly straight down (not quite: the view keeps its north). */
export const TACTICAL = 88;
/** How far the view may turn either way (degrees). */
export const MAX_YAW = 30;
/** How far from what it looks at the camera stands (tiles): beyond anything that rises from the board. */
const DISTANCE = 60;

/** The flat board's camera as the diorama reads it (CSS pixels; `x`, `y`: the map's top-left corner). */
export interface FlatView {
  x: number;
  y: number;
  /** CSS pixels per tile. */
  tile: number;
  viewW: number;
  viewH: number;
  insetTop: number;
  insetBottom: number;
  /** The map's size in tiles. */
  mapW: number;
  mapH: number;
}

/**
 * How much smaller than on the flat board a tile is filmed: as big where the board's height
 * limits the fit (a landscape screen: the tilted board is shorter than the flat one, so it fits,
 * a tile keeping its whole multiple of pixels), a little smaller where its width does (a phone
 * upright), so the turned and swaying board keeps its edges on the screen.
 */
const WIDTH_FIT = 0.92;

function fitFactor(v: FlatView): number {
  const freeH = v.viewH - v.insetTop - v.insetBottom;
  return v.viewW / v.mapW < freeH / v.mapH ? WIDTH_FIT : 1;
}

/** Where the camera looks: a ground point (tiles), CSS pixels per tile, its turn and tilt (radians). */
export interface Pose {
  tx: number;
  tz: number;
  scale: number;
  yaw: number;
  pitch: number;
}

/** Screen row (CSS px) of the middle of the board's free area, between the interface's bars. */
const freeMiddle = (v: FlatView) => (v.insetTop + v.viewH - v.insetBottom) / 2;

/** The pose matching the flat view: it looks at the ground point the flat board shows in the middle of its free area, a tile as wide (`fitFactor`). */
export function poseFor(v: FlatView, yaw: number, pitch: number, out: Pose = { tx: 0, tz: 0, scale: 1, yaw: 0, pitch: 0 }): Pose {
  out.tx = (v.viewW / 2 - v.x) / v.tile;
  out.tz = (freeMiddle(v) - v.y) / v.tile;
  out.scale = v.tile * fitFactor(v);
  out.yaw = yaw;
  out.pitch = pitch;
  return out;
}

/** Puts `camera` at `pose`, its target shown in the middle of the free area of a `v.viewW` x `v.viewH` screen. */
export function placeCamera(camera: OrthographicCamera, pose: Pose, v: FlatView): void {
  const flat = Math.cos(pose.pitch) * DISTANCE;
  camera.position.set(pose.tx + Math.sin(pose.yaw) * flat, Math.sin(pose.pitch) * DISTANCE, pose.tz + Math.cos(pose.yaw) * flat);
  camera.up.set(0, 1, 0);
  camera.lookAt(pose.tx, 0, pose.tz);
  const mid = freeMiddle(v);
  camera.left = -v.viewW / 2 / pose.scale;
  camera.right = v.viewW / 2 / pose.scale;
  camera.top = mid / pose.scale;
  camera.bottom = -(v.viewH - mid) / pose.scale;
  camera.near = DISTANCE - 40;
  camera.far = DISTANCE + 80;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

const ray = new Raycaster();
const ndc = new Vector2();
const at = new Vector3();

/** Casts the ray of screen point (sx, sy) (CSS px of a `viewW` x `viewH` view): its origin and direction, in `ray.ray`. */
function cast(camera: OrthographicCamera, viewW: number, viewH: number, sx: number, sy: number): Raycaster['ray'] {
  ndc.set((sx / viewW) * 2 - 1, 1 - (sy / viewH) * 2);
  ray.setFromCamera(ndc, camera);
  return ray.ray;
}

/** The ground point (x, z) in tiles under screen point (sx, sy) (CSS px), at height `y`; null when the ray misses. */
export function groundAt(camera: OrthographicCamera, viewW: number, viewH: number, sx: number, sy: number, y = 0): [number, number] | null {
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
const PICK_TOP = 1.6;
const PICK_FLOOR = -0.6;
/** Steps of the walk down the ray, per tile it crosses (the drawings' pixels: 16 per tile). */
const PICK_STEPS = 16;

/**
 * The tile under screen point (sx, sy) (CSS px): the first one along its ray whose surface
 * (`surface(x, z)`: the top of the ground or the scenery standing there, tiles) the ray goes
 * under, so a tap on a mountain's peak finds the mountain's tile. Null off the map.
 */
export function pickTile(camera: OrthographicCamera, viewW: number, viewH: number, sx: number, sy: number, mapW: number, mapH: number, surface: (x: number, z: number) => number): [number, number] | null {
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
