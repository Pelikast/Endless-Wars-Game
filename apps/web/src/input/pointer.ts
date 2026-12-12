import type { BoardControls } from './keyboard.js';
import type { Camera } from '../render/camera.js';

/**
 * The camera the pointer moves: the board's, or the HD-2D diorama's view of it, which also turns
 * with a twist and turns and tilts with a drag of the mouse's right or middle button (`orbit`:
 * false when it did not).
 */
export type PointerCamera = Pick<Camera, 'tileDev' | 'screenToTile' | 'pan' | 'zoomAt'> & { twist?(radians: number): void; orbit?(dx: number, dy: number): boolean; atTop?(): boolean };

/** What the pointer listens on: the board's canvas (a stand-in in the tests). */
type PointerSurface = Pick<HTMLElement, 'addEventListener' | 'removeEventListener' | 'setPointerCapture'> & { getBoundingClientRect(): { left: number; top: number } };

/**
 * A press held still this long is a held one: Dual Strike's 20 frames (`TouchState.holdDelay`),
 * after which the stylus shows the fire range of the unit under it (`MapTouch_HandleTileTap`).
 */
const HOLD_MS = 333;
/** And this long on anything else: the tile's info sheet. */
const LONG_PRESS_MS = 500;
/**
 * How far two fingers must twist (radians) before a pinch also turns the camera: below it a pinch
 * only zooms, so a thumb that rolls a little while zooming does not swing the board. The owner's
 * choice (02/11/2026): 20° from the starting top view, where turning is rarely meant, and 10° once
 * the view has been turned, where it is (map apps use 15–20°; Mapbox's Android default is 15.3°).
 */
const TWIST_FROM_TOP = (20 * Math.PI) / 180;
const TWIST_TURNED = (10 * Math.PI) / 180;
const DRAG_PX: Partial<Record<string, number>> = { mouse: 4, pen: 8, touch: 10 };

/** A pointer that is down: where it is now, where it went down, its kind and button. */
interface Pt {
  x: number;
  y: number;
  sx: number;
  sy: number;
  type: string;
  button: number;
}

type Gesture = 'none' | 'pending' | 'drag' | 'orbit' | 'paint' | 'pinch' | 'range' | 'done';

/** A two-finger gesture as last seen, and how far it has twisted before it turns the camera. */
interface Pinch {
  dist: number;
  mx: number;
  my: number;
  /** The camera's tile size when the pinch began: the zoom follows the fingers from there. */
  dev: number;
  angle: number;
  twisted: number;
  turning: boolean;
  threshold: number;
}

/** The gestures on the board, read from the pointer events of its surface. */
class BoardPointer {
  private readonly pts = new Map<number, Pt>();
  private gesture: Gesture = 'none';
  /** The last tile a brush stroke painted ("x,y"): a stroke paints each tile it crosses once. */
  private painted = '';
  private longTimer: ReturnType<typeof setTimeout> | undefined;
  private pinch: Pinch = { dist: 0, mx: 0, my: 0, dev: 0, angle: 0, twisted: 0, turning: false, threshold: TWIST_FROM_TOP };

  constructor(
    private readonly el: PointerSurface,
    private readonly camera: PointerCamera,
    private readonly ctrl: BoardControls,
  ) {}

  private local(e: PointerEvent | WheelEvent): readonly [number, number] {
    const r = this.el.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  stopLong(): void {
    if (this.longTimer) clearTimeout(this.longTimer);
    this.longTimer = undefined;
  }

  /** Distance, middle and angle of the first two pointers (called with at least two down). */
  private pinchInfo() {
    const [a = { x: 0, y: 0 }, b = a] = this.pts.values();
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, angle: Math.atan2(b.y - a.y, b.x - a.x) };
  }

  readonly down = (e: PointerEvent): void => {
    const [x, y] = this.local(e);
    this.el.setPointerCapture(e.pointerId);
    this.pts.set(e.pointerId, { x, y, sx: x, sy: y, type: e.pointerType, button: e.button });
    if (this.pts.size === 1) {
      this.gesture = 'pending';
      this.stopLong();
      this.longTimer = setTimeout(() => this.hold(x, y, e.button), HOLD_MS);
    } else if (this.pts.size === 2) {
      this.stopLong();
      if (this.gesture === 'paint') this.ctrl.strokeEnd?.();
      if (this.gesture === 'range') this.ctrl.hideRange?.();
      this.gesture = 'pinch';
      const threshold = this.camera.atTop?.() === false ? TWIST_TURNED : TWIST_FROM_TOP;
      this.pinch = { ...this.pinchInfo(), dev: this.camera.tileDev, twisted: 0, turning: false, threshold };
    }
  };

  /**
   * A press held still, with any button: on a unit that can fire, its fire range until the press
   * ends, as the games' B and Dual Strike's stylus show it. On anything else the main button goes
   * on to the info sheet.
   */
  private hold(x: number, y: number, button: number): void {
    if (this.gesture !== 'pending') return;
    const tile = this.camera.screenToTile(x, y);
    if (tile && this.ctrl.showRange?.(tile[0], tile[1])) {
      this.gesture = 'range';
      navigator.vibrate?.(20);
    } else if (button === 0) {
      this.longTimer = setTimeout(() => this.longPress(x, y), LONG_PRESS_MS - HOLD_MS);
    }
  }

  /** A press held still for long on a tile with no range to show: its info sheet. */
  private longPress(x: number, y: number): void {
    if (this.gesture !== 'pending') return;
    this.gesture = 'done';
    const tile = this.camera.screenToTile(x, y);
    if (tile) {
      navigator.vibrate?.(20);
      this.ctrl.showInfo(tile[0], tile[1]);
    }
  }

  readonly move = (e: PointerEvent): void => {
    const [x, y] = this.local(e);
    const p = this.pts.get(e.pointerId);
    if (!p) {
      if (e.pointerType === 'mouse') {
        const tile = this.camera.screenToTile(x, y);
        if (tile) this.ctrl.hover(tile[0], tile[1]);
      }
      return;
    }
    const dx = x - p.x;
    const dy = y - p.y;
    p.x = x;
    p.y = y;
    if (this.gesture === 'pending' && p.button === 0 && this.ctrl.paintDrag?.(p.type)) this.startStroke(p);
    if (this.gesture === 'paint') {
      const tile = this.camera.screenToTile(x, y);
      if (tile) this.paint(tile);
    } else if (this.gesture === 'pending' && Math.hypot(x - p.sx, y - p.sy) > (DRAG_PX[p.type] ?? 8)) {
      this.stopLong();
      this.gesture = p.button !== 0 && this.camera.orbit?.(x - p.sx, y - p.sy) ? 'orbit' : 'drag';
      if (this.gesture === 'drag') this.camera.pan(x - p.sx, y - p.sy);
    } else if (this.gesture === 'orbit') {
      this.camera.orbit?.(dx, dy);
    } else if (this.gesture === 'drag') {
      this.camera.pan(dx, dy);
    } else if (this.gesture === 'pinch' && this.pts.size >= 2) {
      this.pinchMove();
    }
  };

  /** Editor brush: paint every tile the pointer goes over, starting where it went down. */
  private startStroke(p: Pt): void {
    const start = this.camera.screenToTile(p.sx, p.sy);
    this.gesture = 'paint';
    this.stopLong();
    this.ctrl.strokeStart?.();
    if (start) {
      this.painted = '';
      this.paint(start);
    }
  }

  private paint(tile: readonly [number, number]): void {
    const key = `${tile[0]},${tile[1]}`;
    if (key === this.painted) return;
    this.painted = key;
    this.ctrl.tap(tile[0], tile[1]);
  }

  /** Zoom relative to the pinch start (the camera snaps to whole device pixels), pan with the fingers' middle, turn with their twist. */
  private pinchMove(): void {
    const { camera, pinch } = this;
    const now = this.pinchInfo();
    if (pinch.dist > 0) camera.zoomAt((pinch.dev * now.dist) / pinch.dist / camera.tileDev, now.mx, now.my);
    camera.pan(now.mx - pinch.mx, now.my - pinch.my);
    // The turn between two moves, the shorter way round; held back until the fingers have twisted
    // past the threshold, then followed from there (no jump by the angle spent crossing it).
    const turn = Math.atan2(Math.sin(now.angle - pinch.angle), Math.cos(now.angle - pinch.angle));
    if (pinch.turning) camera.twist?.(turn);
    else pinch.turning = Math.abs((pinch.twisted += turn)) > pinch.threshold;
    pinch.mx = now.mx;
    pinch.my = now.my;
    pinch.angle = now.angle;
  }

  readonly up = (e: PointerEvent): void => {
    const p = this.pts.get(e.pointerId);
    if (!p) return;
    this.pts.delete(e.pointerId);
    this.stopLong();
    if (this.gesture === 'paint') this.ctrl.strokeEnd?.();
    if (this.gesture === 'range') this.ctrl.hideRange?.();
    if (this.gesture === 'pending' && e.type === 'pointerup') this.click(p);
    if (this.pts.size === 0) this.gesture = 'none';
    else if (this.gesture === 'pinch') this.gesture = 'done';
  };

  /** A press released before it became a gesture: tap with the main button, cancel (or info) with the right one. */
  private click(p: Pt): void {
    const tile = this.camera.screenToTile(p.x, p.y);
    if (p.button === 2) {
      if (!this.ctrl.cancel() && tile) this.ctrl.showInfo(tile[0], tile[1]);
    } else if (p.button === 0 && tile) {
      this.ctrl.tap(tile[0], tile[1]);
    } else if (p.button === 0) {
      this.ctrl.cancel();
    }
  }

  readonly wheel = (e: WheelEvent): void => {
    e.preventDefault();
    const [x, y] = this.local(e);
    // Some browsers turn a Shift wheel into a sideways one.
    const step = (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 0.05 : 0.0015);
    if (e.shiftKey && this.camera.twist) this.camera.twist(step);
    else this.camera.zoomAt(Math.exp(-step), x, y);
  };
}

const noMenu = (e: Event) => e.preventDefault();
// The board's pointer handlers did all a touch means: the click the browser sends after it would
// land on what the tap opened (the scrim under an action menu closes it on click). The end of a
// pinch cannot be cancelled (and needs not: it makes no click), and saying so would log an error.
const noClick = (e: Event) => e.cancelable && e.preventDefault();

/**
 * Touch and mouse on the board. Tap = select / move / pick; a press held still = the fire range
 * of the unit under it while it lasts, else the tile's info sheet; drag = pan; pinch or wheel = zoom (a twist of two fingers, or the wheel with Shift,
 * turns a camera that can); right click = cancel, or info when there is nothing to cancel; a drag
 * with the right or middle button turns a camera that can orbit, else pans.
 */
export function attachPointer(el: PointerSurface, camera: PointerCamera, ctrl: BoardControls): () => void {
  const pointer = new BoardPointer(el, camera, ctrl);
  el.addEventListener('pointerdown', pointer.down);
  el.addEventListener('pointermove', pointer.move);
  el.addEventListener('pointerup', pointer.up);
  el.addEventListener('pointercancel', pointer.up);
  el.addEventListener('wheel', pointer.wheel, { passive: false });
  el.addEventListener('contextmenu', noMenu);
  el.addEventListener('touchend', noClick, { passive: false });
  return () => {
    // A press held while the screen closes must not open an info sheet on the next one.
    pointer.stopLong();
    el.removeEventListener('pointerdown', pointer.down);
    el.removeEventListener('pointermove', pointer.move);
    el.removeEventListener('pointerup', pointer.up);
    el.removeEventListener('pointercancel', pointer.up);
    el.removeEventListener('wheel', pointer.wheel);
    el.removeEventListener('contextmenu', noMenu);
    el.removeEventListener('touchend', noClick);
  };
}
