/** What the board inputs drive: a game's controller or the map editor. */
export interface BoardControls {
  cursor: [number, number];
  /** An info sheet is open. */
  info: unknown;
  /** Nothing in progress: cancel opens the menu. */
  readonly idle: boolean;
  tap(x: number, y: number): void;
  hover(x: number, y: number): void;
  moveCursor(dx: number, dy: number): void;
  confirm(): void;
  cancel(): boolean;
  cycleUnit(dir: 1 | -1): void;
  showInfo(x: number, y: number): void;
  /** Editor: dragging with this pointer paints tiles (one undo step) instead of moving the map. */
  paintDrag?(pointerType: string): boolean;
  strokeStart?(): void;
  strokeEnd?(): void;
}

export interface KeyTarget {
  ctrl: BoardControls;
  /** A screen above the board (settings, rules...) gets the keys first; true when it used the key. */
  modalKey(key: string): boolean;
  zoom(factor: number): void;
  menu(): void;
  /** The HD-2D board's top view, and back (T). */
  topView?(): void;
  /** The whole map, and back to the close view (M). */
  wholeMap?(): void;
  /** The title screen: true when a fresh gamepad button was used to go on. */
  anyButton?(): boolean;
}

const DIRS: Record<string, [number, number]> = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  // ZQSD (AZERTY) and WASD (QWERTY).
  z: [0, -1],
  w: [0, -1],
  q: [-1, 0],
  a: [-1, 0],
  s: [0, 1],
  d: [1, 0],
};

/** Keyboard: arrows / ZQSD / WASD, Enter or Space to confirm, Escape to cancel, Tab for the next unit, I for info, +/- to zoom, M for the whole map and back, T for the HD-2D board's top view and back. */
export function attachKeyboard(target: KeyTarget): () => void {
  const onKey = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA')) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (target.modalKey(key)) {
      e.preventDefault();
      return;
    }
    const ctrl = target.ctrl;
    const dir = DIRS[key];
    if (dir && !e.ctrlKey && !e.metaKey) ctrl.moveCursor(dir[0], dir[1]);
    else if (key === 'Enter' || key === ' ') ctrl.confirm();
    else if (key === 'Escape' || key === 'Backspace' || key === 'x') {
      if (!ctrl.cancel() && ctrl.idle) target.menu();
    } else if (key === 'Tab') ctrl.cycleUnit(e.shiftKey ? -1 : 1);
    else if (key === 'PageDown' || key === 'e') ctrl.cycleUnit(1);
    else if (key === 'PageUp') ctrl.cycleUnit(-1);
    else if (key === 'i') {
      if (ctrl.info) ctrl.cancel();
      else ctrl.showInfo(ctrl.cursor[0], ctrl.cursor[1]);
    } else if (key === 't' && target.topView) target.topView();
    else if (key === 'm' && target.wholeMap) target.wholeMap();
    else if (key === '+' || key === '=') target.zoom(1.25);
    else if (key === '-') target.zoom(0.8);
    else return;
    e.preventDefault();
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
