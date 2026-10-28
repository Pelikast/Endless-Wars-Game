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
