import type { BattleLayout } from './layout.js';

/**
 * The HD-2D battle's camera, pure: the same long lens as the board (`rig.ts`), facing the two
 * plinths and framed so that both fit the battle screen's box with the formations where the
 * battle screen has them. On a wide screen the box is the 4:3 rectangle the DS screen fills
 * (its panels and HP show there); on a screen standing upright the panels go to the top and the
 * bottom of the screen in two strips and the box is all the room between them, where the
 * staggered plinths (`layout.ts`) are seen from higher up. The camera dollies in slowly and
 * orbits a few degrees while the fight plays, and shakes a little with the hits.
 */

/** Degrees above the table the camera looks down at the plinths: low on a wide screen, higher on an upright one (the staggered set is deeper). */
const PITCH = 26;
const UPRIGHT_PITCH = 54;
/** A screen at least this much taller than wide stands upright. */
const UPRIGHT = 1.25;
/** Where the formations' middle stands in the box, from its top (the battle screen's ground line, 116 of 192); in the upright room, its middle. */
const FORMATION_ROW = 0.6;
const UPRIGHT_ROW = 0.5;
/** Room around the set across (tiles: its near corners and the slow turn stay in the box), and the height the figures stand over its floor (tiles). */
const SIDE_MARGIN = 1;
const UPRIGHT_MARGIN = 0.65;
const FIGURE_HEIGHT = 1.9;
/** The plinths' thickness under their floor (tiles: `terrain.ts`, `BASE_Y`). */
const THICKNESS = 1.1;
/** How much of the box's height the set may take. */
const FILL_HEIGHT = 0.8;
const UPRIGHT_FILL = 0.94;
/** The slow move: starting this much farther and this far turned (degrees), coming in over `DOLLY_MS`, then turning on to `SWING`. */
const DOLLY = 0.09;
const DOLLY_MS = 1600;
const START_YAW = -5;
const SWING = 7;
const UPRIGHT_SWING = 0.6;
const ORBIT_MS = 7000;
/** How far a hit shakes the view (tiles), at its strongest (a side's shake counts down from 14 frames). */
const SHAKE = 0.05;
const SHAKE_FRAMES = 14;

/** Battle screen rows each panel strip of an upright screen shows: the top rows (ground units' panels, flying units' lines), the bottom ones (flying units' panels, ground units' lines). */
export const STRIP_TOP = 60;
export const STRIP_BOTTOM = 120;
/** CSS pixels around the strips. */
const STRIP_MARGIN = 6;

/**
 * The view in CSS pixels and the battle screen's box in it (`boxTop` from the view's top); on an
 * upright screen, the panel strips' scale (CSS pixels per battle screen pixel) and margin.
 */
export interface BattleScreen {
  viewW: number;
  viewH: number;
  boxW: number;
  boxH: number;
  boxTop: number;
  upright: boolean;
  /** CSS pixels per battle screen pixel of the panels, and the margin around their strips. */
  hudScale: number;
  margin: number;
}

/** Where the camera stands and what it looks at (tiles). */
export interface CameraPlace {
  position: [number, number, number];
  target: [number, number, number];
}

/**
 * The battle screen's box in a view: on a wide screen the 4:3 rectangle of `#stage
 * canvas.battle-scene` (as wide as fits, at most 1024 CSS pixels, centred); upright, the room
 * between the panel strips, which span the screen's width (down to the screen's bottom when no
 * side `flies`: the bottom strip then only shows the COs' lines at the end, over the set).
 */
export function screenBox(viewW: number, viewH: number, flies = false): BattleScreen {
  if (viewH >= viewW * UPRIGHT) {
    const hudScale = (viewW - 2 * STRIP_MARGIN) / 256;
    const top = STRIP_MARGIN + STRIP_TOP * hudScale;
    const bottom = STRIP_MARGIN + (flies ? (192 - STRIP_BOTTOM) * hudScale : 0);
    return { viewW, viewH, boxW: viewW, boxH: viewH - top - bottom, boxTop: top, upright: true, hudScale, margin: STRIP_MARGIN };
  }
  const boxW = Math.min(viewW, (viewH * 4) / 3, 1024);
  const boxH = (boxW * 3) / 4;
  return { viewW, viewH, boxW, boxH, boxTop: (viewH - boxH) / 2, upright: false, hudScale: boxW / 256, margin: 0 };
}

const radians = (deg: number) => (deg * Math.PI) / 180;
const pitchOf = (layout: BattleLayout) => radians(layout.upright ? UPRIGHT_PITCH : PITCH);

/** Distance from the target at which the set fits the box (vertical field of view `fov`, degrees). */
export function fitDistance(layout: BattleLayout, screen: BattleScreen, fov: number): number {
  const pitch = pitchOf(layout);
  const across = layout.width + 2 * (layout.upright ? UPRIGHT_MARGIN : SIDE_MARGIN);
  const tall = layout.upright ? layout.depth * Math.sin(pitch) + (FIGURE_HEIGHT + THICKNESS) * Math.cos(pitch) : layout.depth * Math.sin(pitch) + FIGURE_HEIGHT * Math.cos(pitch);
  // The view's height at distance D is 2 D tan(fov / 2); the box takes boxH / viewH of it.
  const k = 2 * Math.tan(radians(fov) / 2);
  return Math.max((across * screen.viewH) / (k * screen.boxW), (tall * screen.viewH) / (k * screen.boxH * (layout.upright ? UPRIGHT_FILL : FILL_HEIGHT)));
}

const ease = (x: number) => {
  const c = Math.max(0, Math.min(1, x));
  return c * c * (3 - 2 * c);
};

/**
 * Where the camera stands `ms` into the battle: dollied in and turned by then, shaken by the
 * strongest side's `shake` (frames left) along `jitter` (two numbers in -1 to 1).
 */
export function battleCamera(layout: BattleLayout, screen: BattleScreen, fov: number, ms: number, shake: number, jitter: readonly [number, number], out: CameraPlace): CameraPlace {
  const base = fitDistance(layout, screen, fov);
  const distance = base * (1 + DOLLY * (1 - ease(ms / DOLLY_MS)));
  const swing = layout.upright ? UPRIGHT_SWING : 1;
  const yaw = radians((START_YAW + SWING * ease(ms / ORBIT_MS)) * swing);
  const pitch = pitchOf(layout);
  // Raised so the formations sit at their row of the box rather than the view's middle.
  const viewHeight = 2 * distance * Math.tan(radians(fov) / 2);
  const row = screen.boxTop + (layout.upright ? UPRIGHT_ROW : FORMATION_ROW) * screen.boxH;
  const raise = ((row - screen.viewH / 2) / screen.viewH) * viewHeight;
  const amp = SHAKE * Math.min(1, shake / SHAKE_FRAMES);
  // Along the camera's up (square to its line of sight, in the upright plane).
  const t = out.target;
  t[0] = layout.width / 2 - raise * Math.sin(pitch) * Math.sin(yaw) + jitter[0] * amp;
  t[1] = FIGURE_HEIGHT * 0.3 + raise * Math.cos(pitch) + jitter[1] * amp;
  t[2] = layout.centreZ - raise * Math.sin(pitch) * Math.cos(yaw);
  const p = out.position;
  p[0] = t[0] + distance * Math.cos(pitch) * Math.sin(yaw);
  p[1] = t[1] + distance * Math.sin(pitch);
  p[2] = t[2] + distance * Math.cos(pitch) * Math.cos(yaw);
  return out;
}
