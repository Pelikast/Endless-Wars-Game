import { MathUtils, Plane, Raycaster, Vector2, Vector3, type PerspectiveCamera } from 'three';

/**
 * The diorama's camera, pure: where it stands for the flat board's camera (the same pan and zoom,
 * so every gesture, follow and fit keeps working), and which tile is under a point of the screen
 * (a ray cast on the ground's plane). World units are tiles: x runs east, z south, y up.
 */

/** Vertical field of view (degrees): narrow, as a miniature photographed from afar. */
export const FOV = 30;
/** Tilt of the view above the ground (degrees), and how far the view may turn either way. */
const PITCH = 52;
export const MAX_YAW = 30;
/**
 * The diorama is filmed this much closer than the flat board's zoom: the tilted board is
 * foreshortened, so at the same distance it would fill less of the screen.
 */
const CLOSER = 0.8;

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
}

/** Where the camera looks: a ground point (tiles), its distance, and its turn and tilt (radians). */
export interface Pose {
  tx: number;
  tz: number;
  distance: number;
  yaw: number;
  pitch: number;
}

/** Screen row (CSS px) of the middle of the board's free area, between the interface's bars. */
const freeMiddle = (v: FlatView) => (v.insetTop + v.viewH - v.insetBottom) / 2;

/**
 * The pose matching the flat view: it looks at the ground point the flat board shows in the
 * middle of its free area, from the distance at which a tile there spans `tile` pixels.
 */
export function poseFor(v: FlatView, yaw: number, out: Pose = { tx: 0, tz: 0, distance: 0, yaw: 0, pitch: 0 }): Pose {
  out.tx = (v.viewW / 2 - v.x) / v.tile;
  out.tz = (freeMiddle(v) - v.y) / v.tile;
  out.distance = (CLOSER * v.viewH) / (2 * Math.tan(MathUtils.degToRad(FOV / 2)) * v.tile);
  out.yaw = yaw;
  out.pitch = MathUtils.degToRad(PITCH);
  return out;
}

/** Puts `camera` at `pose`, its target shown in the middle of the free area of a `v.viewW` x `v.viewH` screen. */
export function placeCamera(camera: PerspectiveCamera, pose: Pose, v: FlatView): void {
  const flat = Math.cos(pose.pitch) * pose.distance;
  camera.position.set(pose.tx + Math.sin(pose.yaw) * flat, Math.sin(pose.pitch) * pose.distance, pose.tz + Math.cos(pose.yaw) * flat);
  camera.lookAt(pose.tx, 0, pose.tz);
  camera.fov = FOV;
  camera.aspect = v.viewW / v.viewH;
  camera.near = Math.max(0.1, pose.distance * 0.2);
  camera.far = pose.distance * 4 + 60;
  // A window of the full view shifted so the target sits in the middle of the free area.
  camera.setViewOffset(v.viewW, v.viewH, 0, v.viewH / 2 - freeMiddle(v), v.viewW, v.viewH);
  camera.updateMatrixWorld();
}

const ray = new Raycaster();
const ground = new Plane(new Vector3(0, 1, 0), 0);
const ndc = new Vector2();
const hit = new Vector3();

/** The ground point (x, z) in tiles under screen point (sx, sy) (CSS px), at height `y`; null when the ray misses. */
export function groundAt(camera: PerspectiveCamera, viewW: number, viewH: number, sx: number, sy: number, y = 0): [number, number] | null {
  ndc.set((sx / viewW) * 2 - 1, 1 - (sy / viewH) * 2);
  ray.setFromCamera(ndc, camera);
  ground.constant = -y;
  return ray.ray.intersectPlane(ground, hit) ? [hit.x, hit.z] : null;
}

/** The tile at ground point (x, z), or null off a `mapW` x `mapH` map. */
export function tileAt(x: number, z: number, mapW: number, mapH: number): [number, number] | null {
  const tx = Math.floor(x);
  const ty = Math.floor(z);
  return tx >= 0 && ty >= 0 && tx < mapW && ty < mapH ? [tx, ty] : null;
}

/**
 * A drag of (dx, dy) screen pixels as a pan of the flat camera: turned with the view, and
 * stretched in depth where the tilted ground is foreshortened, so the ground follows the finger.
 */
export function panFor(dx: number, dy: number, pose: Pose): [number, number] {
  const across = dx * CLOSER;
  const deep = (dy * CLOSER) / Math.sin(pose.pitch);
  const c = Math.cos(pose.yaw);
  const s = Math.sin(pose.yaw);
  return [across * c + deep * s, -across * s + deep * c];
}
