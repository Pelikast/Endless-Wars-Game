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

const LONG_PRESS_MS = 500;
/**
 * How far two fingers must twist (radians) before a pinch also turns the camera: below it a pinch
 * only zooms, so a thumb that rolls a little while zooming does not swing the board. The owner's
 * choice (02/11/2026): 20° from the starting top view, where turning is rarely meant, and 10° once
 * the view has been turned, where it is (map apps use 15–20°; Mapbox's Android default is 15.3°).
 */
const TWIST_FROM_TOP = (20 * Math.PI) / 180;
const TWIST_TURNED = (10 * Math.PI) / 180;
const DRAG_PX = { mouse: 4, pen: 8, touch: 10 } as Record<string, number>;

interface Pt {
  x: number;
  y: number;
  sx: number;
  sy: number;
  type: string;
  button: number;
}

/**
 * Touch and mouse on the board. Tap = select / move / pick; long press =
 * info sheet; drag = pan; pinch or wheel = zoom (a twist of two fingers, or the wheel with Shift,
 * turns a camera that can); right click = cancel, or info when there is nothing to cancel; a drag
 * with the right or middle button turns a camera that can orbit, else pans.
 */
export function attachPointer(el: PointerSurface, camera: PointerCamera, ctrl: BoardControls): () => void {
  const pts = new Map<number, Pt>();
  let gesture: 'none' | 'pending' | 'drag' | 'orbit' | 'paint' | 'pinch' | 'done' = 'none';
  let painted = '';
  let longTimer: ReturnType<typeof setTimeout> | undefined;
  let pinch = { dist: 0, mx: 0, my: 0, dev: 0, angle: 0, twisted: 0, turning: false, threshold: TWIST_FROM_TOP };

  const local = (e: PointerEvent | WheelEvent) => {
    const r = el.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const stopLong = () => {
    if (longTimer) clearTimeout(longTimer);
    longTimer = undefined;
  };
  /** Distance, middle and angle of the first two pointers (called with at least two down). */
  const pinchInfo = () => {
    const [a = { x: 0, y: 0 }, b = a] = pts.values();
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, angle: Math.atan2(b.y - a.y, b.x - a.x) };
  };

  const down = (e: PointerEvent) => {
    const [x, y] = local(e);
    el.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x, y, sx: x, sy: y, type: e.pointerType, button: e.button });
    if (pts.size === 1) {
      gesture = 'pending';
      stopLong();
      if (e.button === 0) {
        longTimer = setTimeout(() => {
          if (gesture !== 'pending') return;
          gesture = 'done';
          const tile = camera.screenToTile(x, y);
          if (tile) {
            navigator.vibrate?.(20);
            ctrl.showInfo(tile[0], tile[1]);
          }
        }, LONG_PRESS_MS);
      }
    } else if (pts.size === 2) {
      stopLong();
      if (gesture === 'paint') ctrl.strokeEnd?.();
      gesture = 'pinch';
      pinch = { ...pinchInfo(), dev: camera.tileDev, twisted: 0, turning: false, threshold: camera.atTop?.() === false ? TWIST_TURNED : TWIST_FROM_TOP };
    }
  };

  const move = (e: PointerEvent) => {
    const [x, y] = local(e);
    const p = pts.get(e.pointerId);
    if (!p) {
      if (e.pointerType === 'mouse') {
        const tile = camera.screenToTile(x, y);
        if (tile) ctrl.hover(tile[0], tile[1]);
      }
      return;
    }
    const dx = x - p.x;
    const dy = y - p.y;
    p.x = x;
    p.y = y;
    if (gesture === 'pending' && p.button === 0 && ctrl.paintDrag?.(p.type)) {
      // Editor brush: paint every tile the pointer goes over, starting where it went down.
      const start = camera.screenToTile(p.sx, p.sy);
      gesture = 'paint';
      stopLong();
      ctrl.strokeStart?.();
      if (start) {
        painted = `${start[0]},${start[1]}`;
        ctrl.tap(start[0], start[1]);
      }
    }
    if (gesture === 'paint') {
      const tile = camera.screenToTile(x, y);
      if (tile && `${tile[0]},${tile[1]}` !== painted) {
        painted = `${tile[0]},${tile[1]}`;
        ctrl.tap(tile[0], tile[1]);
      }
    } else if (gesture === 'pending' && Math.hypot(x - p.sx, y - p.sy) > (DRAG_PX[p.type] ?? 8)) {
      stopLong();
      gesture = p.button !== 0 && camera.orbit?.(x - p.sx, y - p.sy) ? 'orbit' : 'drag';
      if (gesture === 'drag') camera.pan(x - p.sx, y - p.sy);
    } else if (gesture === 'orbit') {
      camera.orbit?.(dx, dy);
    } else if (gesture === 'drag') {
      camera.pan(dx, dy);
    } else if (gesture === 'pinch' && pts.size >= 2) {
      // Zoom relative to the pinch start (the camera snaps to whole device pixels).
      const now = pinchInfo();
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
  };

  const up = (e: PointerEvent) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    pts.delete(e.pointerId);
    stopLong();
    if (gesture === 'paint') ctrl.strokeEnd?.();
    if (gesture === 'pending' && e.type === 'pointerup') {
      const tile = camera.screenToTile(p.x, p.y);
      if (p.button === 2) {
        if (!ctrl.cancel() && tile) ctrl.showInfo(tile[0], tile[1]);
      } else if (p.button === 0 && tile) {
        ctrl.tap(tile[0], tile[1]);
      } else if (p.button === 0) {
        ctrl.cancel();
      }
    }
    if (pts.size === 0) gesture = 'none';
    else if (gesture === 'pinch') gesture = 'done';
  };

  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const [x, y] = local(e);
    // Some browsers turn a Shift wheel into a sideways one.
    const step = (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 0.05 : 0.0015);
    if (e.shiftKey && camera.twist) camera.twist(step);
    else camera.zoomAt(Math.exp(-step), x, y);
  };
  const noMenu = (e: Event) => e.preventDefault();
  // The board's pointer handlers did all a touch means: the click the browser sends after it would
  // land on what the tap opened (the scrim under an action menu closes it on click). The end of a
  // pinch cannot be cancelled (and needs not: it makes no click), and saying so would log an error.
  const noClick = (e: Event) => e.cancelable && e.preventDefault();

  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', wheel, { passive: false });
  el.addEventListener('contextmenu', noMenu);
  el.addEventListener('touchend', noClick, { passive: false });
  return () => {
    // A press held while the screen closes must not open an info sheet on the next one.
    stopLong();
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
    el.removeEventListener('wheel', wheel);
    el.removeEventListener('contextmenu', noMenu);
    el.removeEventListener('touchend', noClick);
  };
}
