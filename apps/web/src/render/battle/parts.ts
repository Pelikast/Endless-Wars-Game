import type { BattleLayer, BattleUnit } from '@awm/rom';
import type { Rail } from './background.js';
import type { Script } from './script.js';
import type { BattleSideSpec } from './spec.js';
import type { BattleFaces, BattleLine, BattlePiece, PieceKind } from './view.js';

/** The battle screen's moving parts, as its timeline (`BattleScene`) keeps them. */

export type Pose = 'idle' | 'move' | 'stop' | 'fire' | 'destroyed';

export interface Figure {
  x: number;
  y: number;
  z: number;
  /** Moved towards the middle. */
  dx: number;
  pose: Pose;
  scripts: Script[];
  gone: boolean;
  /** Fades out (large figures without a destroyed animation). */
  fade: number;
  delay: number;
  /** Its fall has started (explosion played). */
  fell: boolean;
  /** Explosion effect when it falls. */
  blast: number | null;
}

/** An effect sprite (muzzle flash, sparks, explosion, dust) playing one script where it was started. */
export interface Effect {
  role: Exclude<PieceKind, 'figure' | 'shot'>;
  sprite: number;
  script: Script;
  x: number;
  y: number;
  z: number;
  delay: number;
  side: 0 | 1;
  age: number;
  /** Muzzle flash: drawn like its figure (its scale), moved by these sprite pixels. */
  at?: { ox: number; oy: number; scale: number };
}

/** A projectile: leaving its figure (script 0), or coming in on a target (script 1) until it gets there. */
export interface Shot {
  sprite: number;
  script: Script;
  side: 0 | 1;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  ax: number;
  ay: number;
  delay: number;
  age: number;
  /** Incoming: where it lands, and what happens then. */
  target: { x: number; y: number; hx: number; hy: number; arrive: () => void } | null;
}

export interface Side {
  spec: BattleSideSpec;
  unit: BattleUnit;
  layers: BattleLayer[];
  figures: Figure[];
  /** Figures still standing, by HP: ceil(shown HP / 2), or 1 for large ones. */
  shown: number;
  flash: number;
  shake: number;
  impact: number;
  /** Added to every figure's distance from the middle so the formation is centred in its half. */
  offset: number;
  /** Large flying figure: how far it is moved to stand up in the sky. */
  lift: number;
  /** Large figure on land: how far its drawing reaches below its foot (`BattleSideView.sink`). */
  sink: number;
  /** Spacing of the figures across (the game's x times this), less for wide figures. */
  spread: number;
  /** The farthest its idle formation reaches from the middle. */
  reach: number;
  /** What it shows this frame (`BattleView`). */
  view: SideShown;
}

/** A side's part of the view, kept from frame to frame (its pieces are reused). */
export interface SideShown {
  spec: BattleSideSpec;
  air: boolean;
  lift: number;
  sink: number;
  shake: number;
  impact: number;
  reach: number;
  rail: Rail | null;
  faces: BattleFaces | null;
  line: BattleLine | null;
  pieces: BattlePiece[];
}
