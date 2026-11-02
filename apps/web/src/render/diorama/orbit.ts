import { FREE_HIGHEST, FREE_LOWEST, TOP } from './rig.js';

/**
 * The HD-2D camera's turn and tilt, pure: what the camera orb, the gamepad's right stick, the
 * mouse and a two-finger twist turn, with a short glide after a flick. It starts in the top view
 * (the classic board's) and is kept for the whole visit (one per page, `sessionOrbit`): a new
 * game or the board shown again finds the view as it was.
 */

const DEG = Math.PI / 180;
const LOWEST = FREE_LOWEST * DEG;
const HIGHEST = FREE_HIGHEST * DEG;
const TOP_PITCH = TOP * DEG;
/** How fast a glide slows down (ms for most of its speed to go), and the slowest it keeps (radians per ms). */
const GLIDE_MS = 180;
const STILL = 1e-5;
/**
 * Radians a drag turns and tilts per CSS pixel. A drag takes the board like a globe by its near
 * side: right turns the near side right (the camera goes left round it), down brings the top
 * towards the player (the camera rises).
 */
export const TURN_PER_PX = -0.014;
export const TILT_PER_PX = 0.01;
/** Radians per ms the right stick pushed all the way turns and tilts the camera. */
const STICK_TURN = 0.0021;
const STICK_TILT = 0.0011;

/**
 * The turn and tilt (radians) of the right stick held at (x, y) (-1 to 1, y down) for `dt` ms:
 * right moves the camera right round the board, up raises it; either axis inverted if the player
 * chose so in Options.
 */
export function stickTurn(x: number, y: number, dt: number, invertX: boolean, invertY: boolean): [number, number] {
  return [x * STICK_TURN * dt * (invertX ? -1 : 1), -y * STICK_TILT * dt * (invertY ? -1 : 1)];
}

export class Orbit {
  /** Radians, unbounded (a turn the shorter way never wraps round): 0 looks north from the south. */
  yaw = 0;
  /** Radians above the table. */
  pitch = TOP_PITCH;
  /** The glide after a flick, radians per ms. */
  private spinYaw = 0;
  private spinPitch = 0;
  /** The view the top view was asked from (`toggleTop` goes back to it), or null. */
  private left: { yaw: number; pitch: number } | null = null;

  /** Turns by `yaw` and tilts by `pitch` radians (stopping a glide), the tilt kept in its range. */
  turn(yaw: number, pitch: number): void {
    this.spinYaw = this.spinPitch = 0;
    this.move(yaw, pitch);
  }

  /** A drag of (dx, dy) CSS pixels, on the orb or with the mouse's right button on the board. */
  drag(dx: number, dy: number): void {
    this.turn(dx * TURN_PER_PX, dy * TILT_PER_PX);
  }

  /** Lets go with a speed (radians per ms): the view glides on and slows down. */
  fling(yaw: number, pitch: number): void {
    this.spinYaw = yaw;
    this.spinPitch = pitch;
  }

  /** Moves the glide on by `dt` ms; true while it moves. */
  step(dt: number): boolean {
    if (!this.spinYaw && !this.spinPitch) return false;
    this.move(this.spinYaw * dt, this.spinPitch * dt);
    const k = Math.exp(-dt / GLIDE_MS);
    this.spinYaw = Math.abs(this.spinYaw * k) < STILL ? 0 : this.spinYaw * k;
    this.spinPitch = Math.abs(this.spinPitch * k) < STILL ? 0 : this.spinPitch * k;
    return true;
  }

  /** Back to the top view facing north, by the shorter way round (a double tap on the orb). */
  reset(): void {
    this.spinYaw = this.spinPitch = 0;
    this.yaw = this.north;
    this.pitch = TOP_PITCH;
  }

  /** The turn facing north nearest the one now. */
  private get north(): number {
    return Math.round(this.yaw / (2 * Math.PI)) * 2 * Math.PI;
  }

  /** In the top view, facing north (as the view starts, or after a reset). */
  get atTop(): boolean {
    return this.pitch === TOP_PITCH && this.yaw === this.north;
  }

  /**
   * The top-bar button and T: to the top view, remembering the view it leaves; from the top view,
   * back to that view (the top view stays when there is none).
   */
  toggleTop(): void {
    if (!this.atTop) {
      this.left = { yaw: this.yaw, pitch: this.pitch };
      this.reset();
    } else if (this.left) {
      this.turn(this.left.yaw - this.yaw, this.left.pitch - this.pitch);
      this.left = null;
    }
  }

  private move(yaw: number, pitch: number): void {
    this.yaw += yaw;
    this.pitch = Math.min(HIGHEST, Math.max(LOWEST, this.pitch + pitch));
    // At an end of the range, a glide stops tilting.
    if (this.pitch === LOWEST || this.pitch === HIGHEST) this.spinPitch = 0;
  }
}

/** The HD-2D camera's view for this visit. */
export const sessionOrbit = new Orbit();
