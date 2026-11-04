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

/**
 * A CO's line (`BattleQuotes`: a 64x32 bubble and its words) next to the CO's face in its side's
 * corner, its tail pointing at it: under the panel and its DEF row on the ground (the panel along the
 * top, the bubble's tail up), over them in the air (the panel along the bottom, the tail down).
 */
const LINE_W = 64;
const LINE_H = 32;
/** From the screen's edge to the bubble: its tail's tip comes under (over) the face's inner edge. */
const LINE_INSET = 24;
/** The panel's last row on the ground (DEF, row 6) and its first in the air (DEF, row 17; `Battle_BuildSideTilemaps`). */
const GROUND_PANEL_BOTTOM = 56;
const AIR_PANEL_TOP = 136;

/** The screen rows a side's line takes (from, to). */
export function lineRows(air: boolean): [number, number] {
  return air ? [AIR_PANEL_TOP - LINE_H, AIR_PANEL_TOP] : [GROUND_PANEL_BOTTOM, GROUND_PANEL_BOTTOM + LINE_H];
}

/** Where side `i`'s line shows: the top-left corner of its picture. */
export function linePlace(i: 0 | 1, air: boolean): [number, number] {
  return [i === 0 ? LINE_INSET : W - LINE_INSET - LINE_W, lineRows(air)[0]];
}
