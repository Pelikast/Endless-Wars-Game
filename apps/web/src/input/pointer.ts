import type { BoardControls } from './keyboard.js';
import type { Camera } from '../render/camera.js';

const LONG_PRESS_MS = 500;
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
 * info sheet; drag = pan; pinch or wheel = zoom; right click = cancel, or
 * info when there is nothing to cancel.
 */
export function attachPointer(el: HTMLElement, camera: Camera, ctrl: BoardControls): () => void {
  const pts = new Map<number, Pt>();
  let gesture: 'none' | 'pending' | 'drag' | 'paint' | 'pinch' | 'done' = 'none';
  let painted = '';
  let longTimer: ReturnType<typeof setTimeout> | undefined;
  let pinch = { dist: 0, mx: 0, my: 0, dev: 0 };

  const local = (e: PointerEvent | WheelEvent) => {
    const r = el.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const stopLong = () => {
    if (longTimer) clearTimeout(longTimer);
    longTimer = undefined;
  };
  /** Distance and middle of the first two pointers (called with at least two down). */
  const pinchInfo = () => {
    const [a = { x: 0, y: 0 }, b = a] = pts.values();
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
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
      pinch = { ...pinchInfo(), dev: camera.tileDev };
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
      gesture = 'drag';
      stopLong();
      camera.pan(x - p.sx, y - p.sy);
    } else if (gesture === 'drag') {
      camera.pan(dx, dy);
    } else if (gesture === 'pinch' && pts.size >= 2) {
      // Zoom relative to the pinch start (the camera snaps to whole device pixels).
      const now = pinchInfo();
      if (pinch.dist > 0) camera.zoomAt((pinch.dev * now.dist) / pinch.dist / camera.tileDev, now.mx, now.my);
      camera.pan(now.mx - pinch.mx, now.my - pinch.my);
      pinch.mx = now.mx;
      pinch.my = now.my;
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
    camera.zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)), x, y);
  };
  const noMenu = (e: Event) => e.preventDefault();

  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', wheel, { passive: false });
  el.addEventListener('contextmenu', noMenu);
  return () => {
    // A press held while the screen closes must not open an info sheet on the next one.
    stopLong();
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
    el.removeEventListener('wheel', wheel);
    el.removeEventListener('contextmenu', noMenu);
  };
}
