import type { Rail } from './background.js';
import type { BattleSideSpec } from './spec.js';

/**
 * What the battle screen shows this frame, as the battle's timeline (`BattleScene`) leaves it:
 * read by the painter of the DS screen (`paint.ts`) and by the HD-2D battle diorama, which both
 * draw the same pictures at the same places, each its own way.
 */

/** A frame of one of the game's battle sprites in a palette, and its origin in the canvas. */
export interface BattlePicture {
  c: HTMLCanvasElement;
  ox: number;
  oy: number;
}

/**
 * What a piece is: a figure's layer, a projectile, or one of the effects (muzzle flash, sparks,
 * an explosion, dust); a rapid-fire weapon's flashes and sparks are `gunfire` (`BattleUnit.gun` 2,
 * which the game hits with its light hit sound): small fire, which the HD-2D battle does not light up with.
 */
export type PieceKind = 'figure' | 'shot' | 'muzzle' | 'spark' | 'gunfire' | 'blast' | 'dust';

/** One picture drawn this frame, where the game draws it. */
export interface BattlePiece {
  kind: PieceKind;
  /** Stays the same while the same thing is drawn (a figure's layer script, a shot, an effect). */
  key: object;
  picture: BattlePicture;
  /** Its foot: distance from the screen's middle, height (sprite pixels, up negative), depth (towards the viewer). */
  d: number;
  y: number;
  z: number;
  scale: number;
  /** Moved inside its frame (a muzzle flash's place on its figure), in sprite pixels. */
  ox: number;
  oy: number;
  alpha: number;
}

/** A CO's faces by mood, the army's colour behind them, and the bubble and line said at the end. */
export interface BattleFaces {
  start: HTMLCanvasElement;
  end: HTMLCanvasElement;
  back: HTMLCanvasElement;
}
export interface BattleLine {
  bubble: HTMLCanvasElement;
  line: HTMLCanvasElement;
}

export interface BattleSideView {
  readonly spec: BattleSideSpec;
  readonly air: boolean;
  /** A large flying figure: how far it is moved to stand up in the sky. */
  readonly lift: number;
  /**
   * A large figure on land: how far its drawing reaches below its foot (sprite pixels at its
   * scale; the game draws them in a box centred on the foot). The battle screen's floor runs on
   * below it; the HD-2D plinth stands it on the bottom of its drawing.
   */
  readonly sink: number;
  /** Frames the side still shakes (a hit, a fall). */
  readonly shake: number;
  /** The frame the shot landed on this side, -1 before. */
  readonly impact: number;
  /** The farthest the formation reaches from the middle (sprite pixels, idle). */
  readonly reach: number;
  readonly rail: Rail | null;
  readonly faces: BattleFaces | null;
  readonly line: BattleLine | null;
  /** In the order the game draws them: figures back to front, projectiles, effects. */
  readonly pieces: readonly BattlePiece[];
}

export interface BattleView {
  /** Frames since the start (the game's 60 per second). */
  readonly t: number;
  /** How far the sides have slid in (0 to 1), and out at the end. */
  readonly open: number;
  /** The fight is over: the COs show their end moods. */
  readonly ending: boolean;
  /** The COs say their lines. */
  readonly saying: boolean;
  readonly sides: readonly [BattleSideView, BattleSideView];
}
