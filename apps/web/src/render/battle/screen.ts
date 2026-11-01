/** Geometry of the battle screen: a 256x192 canvas, the DS top screen, split in two 128-pixel halves. */
export const W = 256;
export const H = 192;
/** Ground line (z = 0) and how far depth moves a figure down the screen. */
export const GROUND = 116;
export const DEPTH_Y = 0.42;
/** Perspective: figures shrink with depth (z from -80, far, to 80, near). */
export const depthScale = (z: number) => 1 + z / 260;
/** Air units fly: their figures stand this far up, over a sky with the land far below. */
export const AIR_GROUND = 100;
/** Bottom of the backdrop, and rows of floor below it down to the panel's bottom. */
export const HORIZON = 76;
export const FLOOR_ROWS = 160 - HORIZON;
/**
 * Screen point of a foot on side `i` (`air`: a flying side, `lift`: a large flying figure's),
 * `d` away from the middle, `y` up (negative), `z` towards the viewer.
 */
export function screenPoint(i: 0 | 1, air: boolean, lift: number, d: number, y: number, z: number): [number, number] {
  return [128 + (i === 0 ? -d : d), (air ? AIR_GROUND + lift + z * DEPTH_Y * 0.7 : GROUND + z * DEPTH_Y) + y];
}
