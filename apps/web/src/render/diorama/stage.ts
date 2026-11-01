import { Fog, MathUtils, PCFShadowMap, PerspectiveCamera, Scene, SRGBColorSpace, WebGLRenderer, type Color } from 'three';
import { distanceFor, MAX_YAW, placeCamera, poseFor, type FlatView, type Pose } from './rig.js';

/**
 * The diorama's stage: its own canvas and WebGL renderer, the scene, and a camera that lives:
 * it follows the flat board's camera smoothly (pans, zooms, the cursor and the units it follows),
 * turns a little at the player's request (all the way round in the free camera), tilts to the
 * angle asked (straight down in the tactical view), sways very slowly, and shakes with the
 * explosions.
 */

/** Where the camera is asked to look: its tilt (radians), and the free camera's own turn and fit (`rig.poseFor`). */
export interface Aim {
  pitch: number;
  /** The free camera's turn (radians), else null: the player's small turn at the three angles. */
  yaw: number | null;
}

/** Milliseconds for the camera to cover most of the way to where it should be. */
const FOLLOW_MS = 140;
/** Milliseconds for the tilt to cover most of the way (slower: the whole board swings). */
const TILT_MS = 220;
/** The slow sway of an idle camera: degrees of turn, and seconds per sway. */
const SWAY_DEG = 0.6;
const SWAY_S = 14;

export class Stage {
  readonly canvas = document.createElement('canvas');
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera();
  /** Where the camera is now, and where it heads (the flat camera's pose with the player's turn). */
  readonly pose: Pose = { tx: 0, tz: 0, scale: 32, yaw: 0, pitch: 1 };
  readonly goal: Pose = { ...this.pose };
  /** The pose shown this frame: with the sway and the shake. */
  private readonly shown: Pose = { ...this.pose };
  /** The player's turn of the view (radians, within `MAX_YAW`). */
  private turn = 0;
  /** How far the camera stands from its target now (tiles). */
  distance = 1;
  private clock = 0;
  private started = false;

  constructor(maxPixelRatio: number) {
    this.canvas.className = 'diorama';
    this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPixelRatio));
    this.scene.fog = new Fog(0x000000, 30, 90);
  }

  /** Turns the view by `radians`, as far as `MAX_YAW` either way. */
  twist(radians: number): void {
    const max = MathUtils.degToRad(MAX_YAW);
    this.turn = Math.max(-max, Math.min(max, this.turn + radians));
  }

  /** Sizes the drawing to `w` x `h` CSS pixels. */
  resize(w: number, h: number): void {
    this.renderer.setSize(w, h, false);
  }

  /**
   * Moves the camera by `dt` ms towards the flat view `v` seen as `aim` asks, shaken by `shake`
   * tiles; the fog and background take `background`. The free camera's tilt follows as fast as a
   * pan: the player's own hand turns it.
   */
  update(dt: number, v: FlatView, aim: Aim, shake: number, background: Color): void {
    this.clock += dt;
    const free = aim.yaw !== null;
    poseFor(v, aim.yaw ?? this.turn, aim.pitch, this.goal, aim.yaw);
    const k = this.started ? 1 - Math.exp(-dt / FOLLOW_MS) : 1;
    const tilt = free ? k : this.started ? 1 - Math.exp(-dt / TILT_MS) : 1;
    this.started = true;
    const p = this.pose;
    // The same turn the shorter way round (the free camera's turn is unbounded).
    p.yaw += Math.round((this.goal.yaw - p.yaw) / (2 * Math.PI)) * 2 * Math.PI;
    p.tx += (this.goal.tx - p.tx) * k;
    p.tz += (this.goal.tz - p.tz) * k;
    // Zooms ease in proportion (a doubling takes as long either way).
    p.scale *= (this.goal.scale / p.scale) ** k;
    p.yaw += (this.goal.yaw - p.yaw) * k;
    p.pitch += (this.goal.pitch - p.pitch) * tilt;
    const sway = MathUtils.degToRad(SWAY_DEG) * Math.sin((this.clock / 1000 / SWAY_S) * Math.PI * 2);
    const shown = this.shown;
    shown.tx = p.tx + (Math.random() * 2 - 1) * shake;
    shown.tz = p.tz + (Math.random() * 2 - 1) * shake;
    shown.scale = p.scale;
    shown.pitch = p.pitch;
    shown.yaw = p.yaw + sway;
    placeCamera(this.camera, shown, v);
    this.distance = distanceFor(shown, v.viewH);
    this.scene.background = background;
    const fog = this.scene.fog as Fog;
    fog.color.copy(background);
    // The table fades out far beyond the board.
    fog.near = this.distance + 18;
    fog.far = this.distance + 70;
  }

  /** The view's turn the panels face (the camera's yaw now). */
  get yaw(): number {
    return this.shown.yaw;
  }

  dispose(): void {
    this.renderer.dispose();
  }
}
