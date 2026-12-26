import { BACKBOARD_HEIGHT, type BattleLayout } from './layout.js';

/**
 * The HD-2D battle's camera, pure: the same long lens as the board (`rig.ts`), facing the two
 * blocks side by side (plinth and backboard; the armies face each other across the gap) and
 * framed so that both fit the battle screen's box, centred in it. On a wide screen the box is the
 * 4:3 rectangle the DS screen fills (its panels show there, over the boards' skies, as over the
 * battle screen's); on a screen standing upright the panels go to two strips (inside its safe
 * area) that come against the blocks from above and below, the blocks taking the screen's width
 * from a little higher, the table around them. The camera dollies in slowly and orbits a few
 * degrees while the fight plays, and shakes a little with the hits.
 */

/** Degrees above the table the camera looks down at the plinths: a little higher upright, where the room is tall. */
const PITCH = 26;
const UPRIGHT_PITCH = 32;
/** A screen at least this much taller than wide stands upright. */
const UPRIGHT = 1.25;
/** Room around the set across (tiles: its near corners and the slow turn stay in the box). */
const SIDE_MARGIN = 1;
const UPRIGHT_MARGIN = 0.5;
/** The blocks' thickness under their floor (tiles: `terrain.ts`, `BASE_Y`). */
const THICKNESS = 1.1;
/** How much of the box's height the blocks may take. */
const FILL_HEIGHT = 0.92;
/** CSS pixels between the blocks and an upright screen's panel strips. */
export const STRIP_GAP = 8;
/** The slow move: starting this much farther and this far turned (degrees), coming in over `DOLLY_MS`, then turning on to `SWING` (less upright, where the pair fills the width). */
const DOLLY = 0.09;
const DOLLY_MS = 1600;
const START_YAW = -5;
const SWING = 7;
const UPRIGHT_TURN = 0.5;
const ORBIT_MS = 7000;
/** How far a hit shakes the view (tiles), at its strongest (a side's shake counts down from 14 frames). */
const SHAKE = 0.05;
const SHAKE_FRAMES = 14;

/** Battle screen rows of the panels each strip of an upright screen shows: the top rows (ground units' panels), the bottom ones (flying units' panels). */
export const STRIP_TOP = 60;
export const STRIP_BOTTOM = 120;
/** CSS pixels between the strips and the safe area's edges. */
const STRIP_MARGIN = 6;

/** How far the screen's safe area stands in from each edge (CSS pixels: a phone's notch and home bar). */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * The view in CSS pixels and the battle screen's box in it (`boxTop` from the view's top); the
 * panels' scale (CSS pixels per battle screen pixel) and, upright, where their strips may go:
 * their left edge, the highest the top strip's top may be and the lowest the bottom strip's.
 */
export interface BattleScreen {
  viewW: number;
  viewH: number;
  boxW: number;
  boxH: number;
  boxTop: number;
  upright: boolean;
  hudScale: number;
  stripLeft: number;
  stripTop: number;
  stripBottom: number;
}

/** Where the camera stands and what it looks at (tiles). */
export interface CameraPlace {
  position: [number, number, number];
  target: [number, number, number];
}

/**
 * The battle screen's box in a view: on a wide screen the 4:3 rectangle of `#stage
 * canvas.battle-scene` (as wide as fits, at most 1024 CSS pixels, centred); upright, the room
 * between the panel strips at their highest and lowest (`stripTop`, `stripBottom`: the strips
 * then come against the blocks); the strips span the safe area's width.
 */
export function screenBox(viewW: number, viewH: number, safe: Insets = NO_INSETS): BattleScreen {
  if (viewH >= viewW * UPRIGHT) {
    const stripLeft = safe.left + STRIP_MARGIN;
    const hudScale = (viewW - stripLeft - safe.right - STRIP_MARGIN) / 256;
    const stripTop = safe.top + STRIP_MARGIN;
    const stripBottom = viewH - safe.bottom - STRIP_MARGIN - (192 - STRIP_BOTTOM) * hudScale;
    const top = stripTop + STRIP_TOP * hudScale + STRIP_GAP;
    return { viewW, viewH, boxW: viewW, boxH: stripBottom - STRIP_GAP - top, boxTop: top, upright: true, hudScale, stripLeft, stripTop, stripBottom };
  }
  const boxW = Math.min(viewW, (viewH * 4) / 3, 1024);
  const boxH = (boxW * 3) / 4;
  return { viewW, viewH, boxW, boxH, boxTop: (viewH - boxH) / 2, upright: false, hudScale: boxW / 256, stripLeft: 0, stripTop: 0, stripBottom: 0 };
}

const offset: [number, number] = [0, 0];

const radians = (deg: number) => (deg * Math.PI) / 180;

/** How tall the blocks look from `pitch` (radians; tiles, nearly orthographic): the plinths' floor seen from above, the boards and the blocks' fronts upright. */
const blocksTall = (layout: BattleLayout, pitch: number) => layout.depth * Math.sin(pitch) + (BACKBOARD_HEIGHT + THICKNESS) * Math.cos(pitch);

/** Distance from the target at which the set fits the box (vertical field of view `fov`, degrees). */
export function fitDistance(layout: BattleLayout, screen: BattleScreen, fov: number): number {
  const pitch = radians(screen.upright ? UPRIGHT_PITCH : PITCH);
  const across = layout.width + 2 * (screen.upright ? UPRIGHT_MARGIN : SIDE_MARGIN);
  const tall = blocksTall(layout, pitch);
  // The view's height at distance D is 2 D tan(fov / 2); the box takes boxH / viewH of it.
  const k = 2 * Math.tan(radians(fov) / 2);
  return Math.max((across * screen.viewH) / (k * screen.boxW), (tall * screen.viewH) / (k * screen.boxH * FILL_HEIGHT));
}

const ease = (x: number) => {
  const c = Math.max(0, Math.min(1, x));
  return c * c * (3 - 2 * c);
};

/** How far the hits move the view from where it would stand (tiles across and up): `shake` frames left, `jitter` two numbers in -1 to 1. */
export function shakeOffset(shake: number, jitter: readonly [number, number], out: [number, number]): [number, number] {
  const amp = SHAKE * Math.min(1, shake / SHAKE_FRAMES);
  out[0] = jitter[0] * amp;
  out[1] = jitter[1] * amp;
  return out;
}

/** A CSS length or place brought onto a whole pixel of a screen with `ratio` device pixels per CSS pixel: a pixelated canvas moved by a part of one is resampled, its rows growing and shrinking as it goes. */
export const onDevicePixel = (css: number, ratio: number): number => Math.round(css * ratio) / ratio;

/**
 * Where the camera stands `ms` into the battle: dollied in and turned by then, shaken by the
 * strongest side's `shake` (frames left) along `jitter` (two numbers in -1 to 1).
 */
export function battleCamera(layout: BattleLayout, screen: BattleScreen, fov: number, ms: number, shake: number, jitter: readonly [number, number], out: CameraPlace): CameraPlace {
  const base = fitDistance(layout, screen, fov);
  const distance = base * (1 + DOLLY * (1 - ease(ms / DOLLY_MS)));
  const yaw = radians((START_YAW + SWING * ease(ms / ORBIT_MS)) * (screen.upright ? UPRIGHT_TURN : 1));
  const pitch = radians(screen.upright ? UPRIGHT_PITCH : PITCH);
  // Aimed at the blocks' middle as seen (half way from the boards' tops to the blocks' front feet), in the middle of the box.
  const midZ = layout.depth / 2;
  const midY = (blocksTall(layout, pitch) / 2 - THICKNESS * Math.cos(pitch) - layout.depth * Math.sin(pitch) + midZ * Math.sin(pitch)) / Math.cos(pitch);
  const viewHeight = 2 * distance * Math.tan(radians(fov) / 2);
  const row = screen.boxTop + screen.boxH / 2;
  const raise = ((row - screen.viewH / 2) / screen.viewH) * viewHeight;
  shakeOffset(shake, jitter, offset);
  // Along the camera's up (square to its line of sight, in the upright plane).
  const t = out.target;
  t[0] = layout.width / 2 - raise * Math.sin(pitch) * Math.sin(yaw) + offset[0];
  t[1] = midY + raise * Math.cos(pitch) + offset[1];
  t[2] = midZ - raise * Math.sin(pitch) * Math.cos(yaw);
  const p = out.position;
  p[0] = t[0] + distance * Math.cos(pitch) * Math.sin(yaw);
  p[1] = t[1] + distance * Math.sin(pitch);
  p[2] = t[2] + distance * Math.cos(pitch) * Math.cos(yaw);
  return out;
}
