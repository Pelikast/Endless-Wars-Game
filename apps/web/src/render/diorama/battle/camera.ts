import { FORMATION_Z, type BattleLayout } from './layout.js';

/**
 * The HD-2D battle's camera, pure: the same long lens as the board (`rig.ts`), low over the
 * table and facing the two plinths, framed so that both fit the battle screen's box (the 4:3
 * rectangle the DS screen fills, where the panels and their HP show) with the formations where
 * the battle screen has them; it dollies in slowly and orbits a few degrees while the fight
 * plays, and shakes a little with the hits.
 */

/** Degrees above the table the camera looks down at the plinths. */
const BATTLE_PITCH = 26;
/** Where the formations' middle stands in the box, from its top (the battle screen's ground line, 116 of 192). */
const FORMATION_ROW = 0.6;
/** Room around the set across (tiles: its near corners and the slow turn stay in the box), and the height the figures stand over its floor (tiles). */
const SIDE_MARGIN = 1;
const FIGURE_HEIGHT = 1.9;
/** How much of the box's height the set may take. */
const FILL_HEIGHT = 0.8;
/** The slow move: starting this much farther and this far turned (degrees), coming in over `DOLLY_MS`, then turning on to `SWING`. */
const DOLLY = 0.09;
const DOLLY_MS = 1600;
const START_YAW = -5;
const SWING = 7;
const ORBIT_MS = 7000;
/** How far a hit shakes the view (tiles), at its strongest (a side's shake counts down from 14 frames). */
const SHAKE = 0.05;
const SHAKE_FRAMES = 14;

/** The view in CSS pixels, and the battle screen's box in it (centred). */
export interface BattleScreen {
  viewW: number;
  viewH: number;
  boxW: number;
  boxH: number;
}

/** Where the camera stands and what it looks at (tiles). */
export interface CameraPlace {
  position: [number, number, number];
  target: [number, number, number];
}

/** The battle screen's box in a view (`#stage canvas.battle-scene`: as wide as fits 4:3, at most 1024 CSS pixels). */
export function screenBox(viewW: number, viewH: number): BattleScreen {
  const boxW = Math.min(viewW, (viewH * 4) / 3, 1024);
  return { viewW, viewH, boxW, boxH: (boxW * 3) / 4 };
}

/** Distance from the target at which the set fits the box (vertical field of view `fov`, degrees). */
export function fitDistance(layout: BattleLayout, screen: BattleScreen, fov: number): number {
  const pitch = (BATTLE_PITCH * Math.PI) / 180;
  const across = layout.width + 2 * SIDE_MARGIN;
  const tall = layout.depth * Math.sin(pitch) + FIGURE_HEIGHT * Math.cos(pitch);
  // The view's height at distance D is 2 D tan(fov / 2); the box takes boxH / viewH of it.
  const k = 2 * Math.tan((fov * Math.PI) / 360);
  return Math.max((across * screen.viewH) / (k * screen.boxW), (tall * screen.viewH) / (k * screen.boxH * FILL_HEIGHT));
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
  const yaw = ((START_YAW + SWING * ease(ms / ORBIT_MS)) * Math.PI) / 180;
  const pitch = (BATTLE_PITCH * Math.PI) / 180;
  // Raised so the formations sit at their row of the box rather than its middle.
  const viewHeight = 2 * distance * Math.tan((fov * Math.PI) / 360);
  const raise = (FORMATION_ROW - 0.5) * (screen.boxH / screen.viewH) * viewHeight;
  const amp = SHAKE * Math.min(1, shake / SHAKE_FRAMES);
  // Along the camera's up (square to its line of sight, in the upright plane).
  const t = out.target;
  t[0] = layout.middle - raise * Math.sin(pitch) * Math.sin(yaw) + jitter[0] * amp;
  t[1] = FIGURE_HEIGHT * 0.3 + raise * Math.cos(pitch) + jitter[1] * amp;
  t[2] = FORMATION_Z - raise * Math.sin(pitch) * Math.cos(yaw);
  const p = out.position;
  p[0] = t[0] + distance * Math.cos(pitch) * Math.sin(yaw);
  p[1] = t[1] + distance * Math.sin(pitch);
  p[2] = t[2] + distance * Math.cos(pitch) * Math.cos(yaw);
  return out;
}
