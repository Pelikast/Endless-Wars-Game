import { pressCancel, type BoardControls, type KeyTarget } from './keyboard.js';

const REPEAT_DELAY = 260;
const REPEAT_EVERY = 90;
const DEAD_ZONE = 0.5;

// Standard mapping (https://w3c.github.io/gamepad/#remapping).
const A = 0;
const B = 1;
const Y = 3;
const LB = 4;
const RB = 5;
const LT = 6;
const RT = 7;
const BACK = 8;
const START = 9;
const UP = 12;
const DOWN = 13;
const LEFT = 14;
const RIGHT = 15;

/**
 * Gamepad API, polled once per frame: D-pad or left stick moves the cursor
 * (with key-like repeat), A confirms, B cancels (held on a unit: its fire range), shoulders and triggers jump
 * between units, Y shows info, Start opens the menu, Back shows the whole map and goes back to the close view, right stick pans (or turns the HD-2D
 * board's camera: `orbit` says whether it took the stick).
 */
export class GamepadInput {
  private held = new Set<number>();
  private dir: [number, number] | null = null;
  private nextRepeat = 0;
  /** The board whose unit shows its fire range while B is held. */
  private ranging: BoardControls | null = null;

  constructor(
    private target: KeyTarget,
    private pan: (dx: number, dy: number) => void,
    private orbit: (x: number, y: number, dt: number) => boolean = () => false,
  ) {}

  poll(now: number, dt: number): void {
    const pads = navigator.getGamepads?.() ?? [];
    const pad = [...pads].find((p) => p && p.connected);
    if (!pad) return;
    const pressed = (i: number) => !!pad.buttons[i]?.pressed;
    // The title screen: any button pressed goes on.
    if (pad.buttons.some((b, i) => b.pressed && !this.held.has(i)) && this.target.anyButton?.()) {
      pad.buttons.forEach((b, i) => (b.pressed ? this.held.add(i) : this.held.delete(i)));
      return;
    }
    const edge = (i: number) => {
      const p = pressed(i);
      const was = this.held.has(i);
      if (p) this.held.add(i);
      else this.held.delete(i);
      return p && !was;
    };
    // Read only when a button calls for it: the menus have no board controller.
    const ctrl = () => this.target.ctrl;
    if (edge(A)) this.press('Enter', () => ctrl().confirm());
    if (edge(B)) this.press('Escape', () => (this.ranging = pressCancel(this.target)));
    else if (this.ranging && !pressed(B)) {
      this.ranging.hideRange?.();
      this.ranging = null;
    }
    if (edge(Y)) this.press('i', () => (ctrl().info ? ctrl().cancel() : ctrl().showInfo(ctrl().cursor[0], ctrl().cursor[1])));
    if (edge(START)) this.press('Start', () => this.target.menu());
    if (edge(BACK)) this.press('m', () => this.target.wholeMap?.());
    if (edge(LB) || edge(LT)) this.press('PageUp', () => ctrl().cycleUnit(-1));
    if (edge(RB) || edge(RT)) this.press('PageDown', () => ctrl().cycleUnit(1));

    const ax = pad.axes[0] ?? 0;
    const ay = pad.axes[1] ?? 0;
    const dx = pressed(LEFT) ? -1 : pressed(RIGHT) ? 1 : Math.abs(ax) > DEAD_ZONE ? Math.sign(ax) : 0;
    let dy = pressed(UP) ? -1 : pressed(DOWN) ? 1 : Math.abs(ay) > DEAD_ZONE ? Math.sign(ay) : 0;
    if (dx && dy) dy = 0;
    if (!dx && !dy) {
      this.dir = null;
    } else if (!this.dir || this.dir[0] !== dx || this.dir[1] !== dy) {
      this.dir = [dx, dy];
      this.nextRepeat = now + REPEAT_DELAY;
      this.move(dx, dy);
    } else if (now >= this.nextRepeat) {
      this.nextRepeat = now + REPEAT_EVERY;
      this.move(dx, dy);
    }
    const rx = pad.axes[2] ?? 0;
    const ry = pad.axes[3] ?? 0;
    const speed = dt * 0.8;
    if ((Math.abs(rx) > 0.2 || Math.abs(ry) > 0.2) && !this.orbit(rx, ry, dt)) this.pan(-rx * speed, -ry * speed);
  }

  private move(dx: number, dy: number): void {
    const key = dx < 0 ? 'ArrowLeft' : dx > 0 ? 'ArrowRight' : dy < 0 ? 'ArrowUp' : 'ArrowDown';
    this.press(key, () => this.target.ctrl.moveCursor(dx, dy));
  }

  /** Screens above the board see the button as the matching key first. */
  private press(key: string, fallback: () => void): void {
    if (!this.target.modalKey(key)) fallback();
  }
}
