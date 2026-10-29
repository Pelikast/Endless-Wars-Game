import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Session } from '../src/game/session.js';
import { Controller } from '../src/game/controller.js';
import { GamepadInput } from '../src/input/gamepad.js';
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
