import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Session } from '../src/game/session.js';
import { Controller } from '../src/game/controller.js';
import { GamepadInput } from '../src/input/gamepad.js';
import { attachKeyboard } from '../src/input/keyboard.js';
import { attachPointer, type PointerCamera } from '../src/input/pointer.js';
import { Camera } from '../src/render/camera.js';

function pad(pressed: number[], axes = [0, 0, 0, 0]) {
  return { connected: true, axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i) })) };
}

describe('gamepad', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('moves the cursor with repeat, confirms with A, cancels with B and cycles with shoulders', () => {
    const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos: [null, null], seed: 1 });
    const ctrl = new Controller(session);
    ctrl.tap(0, 0);
    let state = pad([]);
    vi.stubGlobal('navigator', { getGamepads: () => [state] });
    const input = new GamepadInput({ ctrl, modalKey: () => false, zoom: () => {}, menu: () => {} }, () => {});
    ctrl.cursor = [4, 3];
    state = pad([15]); // D-pad right
    input.poll(0, 16);
    input.poll(100, 16); // still within the repeat delay
    expect(ctrl.cursor).toEqual([5, 3]);
    input.poll(300, 16); // repeats
    expect(ctrl.cursor).toEqual([6, 3]);
    state = pad([]);
    input.poll(320, 16);
    ctrl.cursor = [4, 3];
    state = pad([0]); // A selects the tank
    input.poll(400, 16);
    expect(ctrl.mode.kind).toBe('selected');
    input.poll(420, 16); // held: no repeat
    expect(ctrl.mode.kind).toBe('selected');
    state = pad([1]); // B cancels
    input.poll(440, 16);
    expect(ctrl.mode.kind).toBe('idle');
    state = pad([5]); // RB: next unit
    input.poll(460, 16);
    expect(ctrl.cursor).toEqual([2, 4]);
  });
});

describe("a unit's fire range, shown while a press is held (the games' B, Dual Strike's held stylus)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  /** The island's game with nothing selected, and how many times the menu was asked for. */
  function game() {
    const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos: [null, null], seed: 1 });
    const ctrl = new Controller(session);
    ctrl.tap(0, 0);
    const asked = { menus: 0 };
    return { ctrl, asked, target: { ctrl, modalKey: () => false, zoom: () => {}, menu: () => void asked.menus++ } };
  }

  it('shows with the gamepad B held on a unit and goes when it is let go; B anywhere else opens the menu', () => {
    const { ctrl, asked, target } = game();
    let state = pad([]);
    vi.stubGlobal('navigator', { getGamepads: () => [state] });
    const input = new GamepadInput(target, () => {});
    ctrl.cursor = [7, 4]; // the enemy tank
    state = pad([1]);
    input.poll(0, 16);
    expect(ctrl.mode.kind).toBe('range');
    input.poll(16, 16); // held
    expect(ctrl.mode.kind).toBe('range');
    state = pad([]);
    input.poll(32, 16);
    expect(ctrl.mode.kind).toBe('idle');
    expect(asked.menus).toBe(0);
    ctrl.cursor = [0, 0]; // the sea
    state = pad([1]);
    input.poll(48, 16);
    expect(ctrl.mode.kind).toBe('idle');
    expect(asked.menus).toBe(1);
  });

  it('shows with Escape held on a unit, whatever the key repeats, and goes when it is let go', () => {
    const { ctrl, asked, target } = game();
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    const detach = attachKeyboard(target);
    const key = (type: string, repeat = false) => win.dispatchEvent(Object.assign(new Event(type), { key: 'Escape', repeat }));
    ctrl.cursor = [10, 5]; // the enemy artillery
    key('keydown');
    expect(ctrl.mode.kind).toBe('range');
    key('keydown', true);
    key('keydown', true);
    expect(ctrl.mode.kind).toBe('range');
    key('keyup');
    expect(ctrl.mode.kind).toBe('idle');
    expect(asked.menus).toBe(0);
    // A unit selected: Escape still cancels it, and shows nothing.
    ctrl.tap(4, 3);
    key('keydown');
    expect(ctrl.mode.kind).toBe('idle');
    key('keyup');
    ctrl.cursor = [0, 0];
    key('keydown');
    expect(asked.menus).toBe(1);
    detach();
  });

  it('shows after a third of a second of a finger held still on a unit, without selecting it; a tap still selects, a hold on open ground still opens the info sheet', () => {
    vi.useFakeTimers();
    const { ctrl } = game();
    const el = Object.assign(new EventTarget(), { setPointerCapture: () => {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) });
    const camera: PointerCamera = { tileDev: 32, screenToTile: (x, y) => [Math.floor(x / 32), Math.floor(y / 32)], pan: () => {}, zoomAt: () => {} };
    attachPointer(el, camera, ctrl);
    const send = (type: string, tx: number, ty: number) => el.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, pointerType: 'touch', button: 0, clientX: tx * 32 + 16, clientY: ty * 32 + 16 }));
    send('pointerdown', 4, 3); // one's own tank
    vi.advanceTimersByTime(300);
    expect(ctrl.mode.kind).toBe('idle');
    vi.advanceTimersByTime(40);
    expect(ctrl.mode.kind).toBe('range');
    // It stays while the finger does, and the info sheet does not follow it.
    vi.advanceTimersByTime(2000);
    expect(ctrl.mode.kind).toBe('range');
    expect(ctrl.info).toBeNull();
    send('pointerup', 4, 3);
    expect(ctrl.mode.kind).toBe('idle');
    // A tap: the unit is selected, with its move range.
    send('pointerdown', 4, 3);
    vi.advanceTimersByTime(100);
    send('pointerup', 4, 3);
    expect(ctrl.mode.kind).toBe('selected');
    ctrl.cancel();
    // Open ground has no range: the info sheet, after half a second as before.
    send('pointerdown', 0, 0);
    vi.advanceTimersByTime(450);
    expect(ctrl.info).toBeNull();
    vi.advanceTimersByTime(100);
    expect(ctrl.info).toEqual([0, 0]);
    send('pointerup', 0, 0);
  });
});

describe('whole map control from the keys', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('switches with the gamepad Back button once per press, after the screens above the board', () => {
    const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos: [null, null], seed: 1 });
    const ctrl = new Controller(session);
    let state = pad([8]);
    vi.stubGlobal('navigator', { getGamepads: () => [state] });
    let switches = 0;
    let modal = false;
    const input = new GamepadInput({ ctrl, modalKey: (key) => modal && key === 'm', zoom: () => {}, menu: () => {}, wholeMap: () => void switches++ }, () => {});
    input.poll(0, 16);
    input.poll(16, 16);
    expect(switches).toBe(1);
    state = pad([]);
    input.poll(32, 16);
    state = pad([8]);
    modal = true;
    input.poll(48, 16);
    expect(switches).toBe(1);
  });
});

describe('turning the free camera', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('gives the right stick to the free camera when it takes it, else pans', () => {
    const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos: [null, null], seed: 1 });
    const ctrl = new Controller(session);
    vi.stubGlobal('navigator', { getGamepads: () => [pad([], [0, 0, 0.8, -0.5])] });
    const pans: number[][] = [];
    const turns: number[][] = [];
    let free = true;
    const input = new GamepadInput({ ctrl, modalKey: () => false, zoom: () => {}, menu: () => {} }, (dx, dy) => pans.push([dx, dy]), (x, y, dt) => free && turns.push([x, y, dt]) > 0);
    input.poll(0, 16);
    expect(turns).toEqual([[0.8, -0.5, 16]]);
    expect(pans).toEqual([]);
    free = false;
    input.poll(16, 16);
    expect(pans.length).toBe(1);
  });

  it('turns with a drag of the right mouse button, pans with the left, and still cancels with a right click', () => {
    const el = Object.assign(new EventTarget(), { setPointerCapture: () => {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) });
    const orbits: number[][] = [];
    const pans: number[][] = [];
    const camera: PointerCamera = { tileDev: 32, screenToTile: () => [1, 1], pan: (dx, dy) => void pans.push([dx, dy]), zoomAt: () => {}, orbit: (dx, dy) => orbits.push([dx, dy]) > 0 };
    let cancels = 0;
    const ctrl = { cursor: [0, 0] as [number, number], info: null, idle: true, tap: () => {}, hover: () => {}, moveCursor: () => {}, confirm: () => {}, cancel: () => (cancels++, true), cycleUnit: () => {}, showInfo: () => {} };
    attachPointer(el, camera, ctrl);
    const send = (type: string, x: number, y: number, button = 0) => el.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, pointerType: 'mouse', button, clientX: x, clientY: y }));
    send('pointerdown', 100, 100, 2);
    send('pointermove', 120, 100);
    send('pointermove', 130, 105);
    send('pointerup', 130, 105);
    expect(orbits).toEqual([[20, 0], [10, 5]]);
    expect(pans).toEqual([]);
    send('pointerdown', 100, 100, 0);
    send('pointermove', 120, 100);
    send('pointerup', 120, 100);
    expect(pans).toEqual([[20, 0]]);
    send('pointerdown', 100, 100, 2);
    send('pointerup', 100, 100, 2);
    expect(cancels).toBe(1);
  });
  it('keeps the click a touch makes from landing on what its tap opened', () => {
    // A tap on a destination opens the action menu and its scrim under the finger; the click the
    // browser sends after the touch closed it again (it reached the scrim, which cancels on click).
    const el = Object.assign(new EventTarget(), { setPointerCapture: () => {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) });
    const camera: PointerCamera = { tileDev: 32, screenToTile: () => [1, 1], pan: () => {}, zoomAt: () => {} };
    const taps: number[][] = [];
    const ctrl = { cursor: [0, 0] as [number, number], info: null, idle: true, tap: (x: number, y: number) => void taps.push([x, y]), hover: () => {}, moveCursor: () => {}, confirm: () => {}, cancel: () => true, cycleUnit: () => {}, showInfo: () => {} };
    const detach = attachPointer(el, camera, ctrl);
    const send = (type: string) => el.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { pointerId: 1, pointerType: 'touch', button: 0, clientX: 40, clientY: 40 }));
    send('pointerdown');
    send('pointerup');
    expect(taps).toEqual([[1, 1]]);
    // Cancelling the touch's end is what stops the browser's click.
    expect(send('touchend')).toBe(false);
    detach();
    expect(send('touchend')).toBe(true);
  });

  it('zooms without turning until two fingers twist past 20° from the top view, 10° once turned', () => {
    const el = Object.assign(new EventTarget(), { setPointerCapture: () => {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) });
    const twists: number[] = [];
    let top = true;
    const camera: PointerCamera = { tileDev: 32, screenToTile: () => [1, 1], pan: () => {}, zoomAt: () => {}, twist: (r) => void twists.push(r), atTop: () => top };
    const ctrl = { cursor: [0, 0] as [number, number], info: null, idle: true, tap: () => {}, hover: () => {}, moveCursor: () => {}, confirm: () => {}, cancel: () => true, cycleUnit: () => {}, showInfo: () => {} };
    attachPointer(el, camera, ctrl);
    const send = (type: string, id: number, x: number, y: number) => el.dispatchEvent(Object.assign(new Event(type), { pointerId: id, pointerType: 'touch', button: 0, clientX: x, clientY: y }));
    // Finger 2 circles finger 1 at a distance of 100 px; `at` places it `deg` degrees round.
    const at = (deg: number) => [200 + 100 * Math.cos((deg * Math.PI) / 180), 200 + 100 * Math.sin((deg * Math.PI) / 180)] as const;
    /** One pinch twisting through `steps` degrees; the turns it gave, in degrees. */
    const pinch = (steps: number[]) => {
      twists.length = 0;
      send('pointerdown', 1, 200, 200);
      send('pointerdown', 2, ...at(0));
      for (const deg of steps) send('pointermove', 2, ...at(deg));
      send('pointerup', 2, 0, 0);
      send('pointerup', 1, 200, 200);
      return twists.map((r) => Math.round(r * (180 / Math.PI)));
    };
    expect(pinch([5, 10, 15, 19])).toEqual([]);
    // Past 20°, the turn follows from there: no jump by the angle spent crossing it.
    expect(pinch([10, 21, 26])).toEqual([5]);
    top = false;
    expect(pinch([5, 9])).toEqual([]);
    expect(pinch([5, 11, 15])).toEqual([4]);
  });
});

describe('camera', () => {
  it('starts on whole device pixels and zooms around the pointer', () => {
    const cam = new Camera(2.625, 20, 20);
    cam.resize(400, 800, 2.625);
    cam.fit();
    expect(Number.isInteger(cam.tileDev)).toBe(true);
    const before = cam.screenToTile(200, 400);
    cam.zoomAt(1.7, 200, 400);
    expect(cam.screenToTile(200, 400)).toEqual(before);
    expect(Math.round(cam.x * 2.625)).toBeCloseTo(cam.x * 2.625, 6);
  });

  it('follows a pinch without steps and draws at the nearest sharp size', () => {
    // A Dual Strike theme: tiles drawn at multiples of 32 device pixels.
    const cam = new Camera(3, 30, 30, 32);
    cam.resize(393, 852, 3);
    cam.fit();
    const start = cam.tileDev;
    cam.zoomAt(1.05, 196, 426);
    expect(cam.tileDev).toBeCloseTo(start * 1.05, 6);
    expect((cam.drawTile * 3) % 32).toBe(0);
    expect(Math.abs(cam.drawTile * 3 - cam.tileDev)).toBeLessThanOrEqual(16);
  });
});
