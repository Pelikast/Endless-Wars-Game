import { describe, expect, it } from 'vitest';
import { MathUtils, PerspectiveCamera, Vector3 } from 'three';
import { aroundTile, Facing, TURN_MS } from '../src/render/diorama/facing.js';
import { Orbit, stickTurn, TILT_PER_PX, TURN_PER_PX } from '../src/render/diorama/orbit.js';
import { aimCamera, distanceFor, FOV, fovFor, FREE_HIGHEST, FREE_LOWEST, followShift, groundAt, lowestPitch, panFor, placeCamera, poseFor, TOP, topness, type FlatView } from '../src/render/diorama/rig.js';
import { Camera } from '../src/render/camera.js';

const rad = MathUtils.degToRad;

/** A phone upright with the interface's bars, the flat board at its whole-map zoom on a 30 x 20 map. */
const phone: FlatView = { x: 0, y: 0, tile: 16, fitTile: 16, viewW: 393, viewH: 852, insetTop: 70, insetBottom: 50, cornerReach: 0, mapW: 30, mapH: 20 };

/** The free camera filming `v` turned by `yaw` and tilted by `pitch` (degrees), fitted as turned. */
function film(v: FlatView, yaw: number, pitch: number) {
  const camera = new PerspectiveCamera();
  const pose = poseFor(v, rad(yaw), rad(pitch));
  placeCamera(camera, pose, v);
  return { camera, pose };
}

/** Screen point (CSS px) of world point (x, y, z). */
function screen(camera: PerspectiveCamera, v: FlatView, x: number, y: number, z: number): [number, number] {
  const p = new Vector3(x, y, z).project(camera);
  return [(p.x * 0.5 + 0.5) * v.viewW, (1 - p.y) * 0.5 * v.viewH];
}

describe('free camera', () => {
  it('fits the whole board, turned any way and tilted from the side to straight down, between the bars', () => {
    for (const yaw of [0, 30, 90, 135, 180, 270]) {
      // Straight down it is the flat board, which on a phone upright may be wider than the screen.
      for (const pitch of [FREE_LOWEST, 30, 54, 70]) {
        const { camera } = film(phone, yaw, pitch);
        for (const [x, z] of [[0, 0], [30, 0], [0, 20], [30, 20]] as const) {
          for (const y of [0, -1.1]) {
            const [sx, sy] = screen(camera, phone, x, y, z);
            // Straight down the board fills the width exactly, as the flat board does.
            expect(sx).toBeGreaterThanOrEqual(-1e-6);
            expect(sx).toBeLessThanOrEqual(phone.viewW + 1e-6);
            expect(sy).toBeGreaterThanOrEqual(phone.insetTop - 1e-6);
            expect(sy).toBeLessThanOrEqual(phone.viewH - phone.insetBottom + 1e-6);
          }
        }
      }
    }
  });

  it('is the flat board\'s picture straight down: every tile where the flat board draws it, on the ground and above it', () => {
    // Zoomed in on a 20 x 20 map, panned to its middle.
    const v: FlatView = { ...phone, mapW: 20, mapH: 20, tile: 45, fitTile: 19.65, x: -260, y: -110 };
    const { camera } = film(v, 0, TOP);
    for (const [i, j] of [[6, 5], [10, 9], [13, 18], [8, 14]] as const) {
      const [sx, sy] = screen(camera, v, i, 0, j);
      expect(Math.abs(sx - (v.x + i * v.tile))).toBeLessThan(0.05);
      expect(Math.abs(sy - (v.y + j * v.tile))).toBeLessThan(0.05);
      // A card's top or a sunken sea a tile up or down: hardly any perspective (a twentieth of a CSS pixel).
      const [hx, hy] = screen(camera, v, i, 1, j);
      expect(Math.hypot(hx - sx, hy - sy)).toBeLessThan(0.05 * 45);
    }
  });

  it('narrows the lens and turns into the flat board only near the top view', () => {
    expect(topness(rad(54))).toBe(0);
    expect(fovFor(rad(54))).toBe(FOV);
    expect(topness(rad(TOP))).toBe(1);
    expect(fovFor(rad(TOP))).toBeLessThan(2);
    let last = 0;
    for (let d = 70; d <= 90; d += 2) {
      const t = topness(rad(d));
      expect(t).toBeGreaterThanOrEqual(last);
      last = t;
    }
  });

  it('fits a board turned a quarter as the same board lying the other way', () => {
    const turned = film(phone, 90, 40).pose.scale;
    const across = film({ ...phone, mapW: 20, mapH: 30 }, 0, 40).pose.scale;
    expect(turned).toBeCloseTo(across, 6);
  });

  it('looks straight down with the board turned as asked, and picks the ground there', () => {
    const v = { ...phone, tile: 40, x: -200, y: -100 };
    const { camera, pose } = film(v, 90, 90);
    expect(camera.matrixWorld.elements.every(Number.isFinite)).toBe(true);
    // Turned a quarter from the east: north is on the screen's right.
    const [ax] = screen(camera, v, pose.tx, 0, pose.tz - 3);
    const [bx] = screen(camera, v, pose.tx, 0, pose.tz);
    expect(ax).toBeGreaterThan(bx);
    const mid = (v.insetTop + v.viewH - v.insetBottom) / 2;
    const g = groundAt(camera, v.viewW, v.viewH, v.viewW / 2, mid)!;
    expect(g[0]).toBeCloseTo(pose.tx, 4);
    expect(g[1]).toBeCloseTo(pose.tz, 4);
  });

  it('aims the screen up square to the view at every tilt', () => {
    const camera = new PerspectiveCamera();
    for (const pitch of [10, 54, 90]) {
      aimCamera(camera, 3, 4, rad(200), rad(pitch), 50);
      camera.updateMatrixWorld();
      const forward = new Vector3(3, 0, 4).sub(camera.position).normalize();
      expect(camera.up.dot(forward)).toBeCloseTo(0, 6);
      expect(camera.up.length()).toBeCloseTo(1, 6);
      expect(camera.position.y).toBeCloseTo(50 * Math.sin(rad(pitch)), 6);
    }
  });

  it('pans the ground under the finger, turned all the way round and low', () => {
    // Close enough that the board overflows the screen every way (else it stays centred, unpanned).
    const v = { ...phone, tile: 120, x: -1500, y: -1000 };
    for (const [yaw, pitch] of [[180, 54], [250, 25], [90, 90]] as const) {
      const { camera, pose } = film(v, yaw, pitch);
      const before = groundAt(camera, v.viewW, v.viewH, 180, 460)!;
      const [px, py] = panFor(12, 8, pose, v.tile);
      const after = film({ ...v, x: v.x + px, y: v.y + py }, yaw, pitch).camera;
      const moved = groundAt(after, v.viewW, v.viewH, 192, 468)!;
      expect(moved[0]).toBeCloseTo(before[0], 1);
      expect(moved[1]).toBeCloseTo(before[1], 1);
    }
  });

  it('films the table down to the bottom of the screen from low and far (the near plane stands before it)', () => {
    const { camera } = film(phone, 30, FREE_LOWEST);
    const g = groundAt(camera, phone.viewW, phone.viewH, phone.viewW / 2, phone.viewH - 1, -1.1)!;
    const depth = -new Vector3(g[0], -1.1, g[1]).applyMatrix4(camera.matrixWorldInverse).z;
    expect(depth).toBeGreaterThan(camera.near);
  });

  it('stands over the peaks when close, however low it is asked to look', () => {
    expect(lowestPitch(300)).toBeCloseTo(rad(FREE_LOWEST));
    const close = 12;
    expect(close * Math.sin(lowestPitch(close))).toBeGreaterThanOrEqual(3.5 - 1e-9);
    expect(lowestPitch(1)).toBeCloseTo(Math.PI / 2);
  });

  it('follows a tile out of the turned view just enough to bring it in', () => {
    const v = { ...phone, tile: 64, x: -600, y: -400 };
    const { pose } = film(v, 90, 54);
    // The target itself is in view.
    expect(followShift(pose, v, Math.floor(pose.tx), Math.floor(pose.tz), 1)).toEqual([0, 0]);
    // Turned a quarter, the screen's width runs north-south: a tile far to the north is off its side.
    const far: [number, number] = [Math.floor(pose.tx), Math.floor(pose.tz) - 8];
    const [dx, dz] = followShift(pose, v, far[0], far[1], 1);
    expect(Math.abs(dx)).toBeLessThan(1e-9);
    expect(dz).toBeLessThan(0);
    const moved = { ...pose, tx: pose.tx + dx, tz: pose.tz + dz };
    const [ex, ez] = followShift(moved, v, far[0], far[1], 1);
    expect(Math.hypot(ex, ez)).toBeLessThan(1e-9);
    expect(distanceFor(pose, v.viewH)).toBeGreaterThan(0);
  });

  it('leaves the flat camera free to put the middle of the view anywhere on the map, and only there', () => {
    const cam = new Camera(3, 30, 20, 32);
    cam.insetTop = 70;
    cam.insetBottom = 50;
    cam.resize(393, 852, 3);
    cam.fit();
    const fitted = cam.y;
    cam.pan(0, 200);
    // The classic board keeps a map that fits its height centred.
    expect(cam.y).toBe(fitted);
    cam.loose = true;
    cam.pan(0, 200);
    expect(cam.y).toBeGreaterThan(fitted);
    cam.pan(10000, 10000);
    const mid = (70 + 852 - 50) / 2;
    expect((cam.viewW / 2 - cam.x) / cam.tile).toBeCloseTo(0, 1);
    expect((mid - cam.y) / cam.tile).toBeCloseTo(0, 1);
  });
});

describe('free camera orbit', () => {
  it('turns like a globe taken by its near side, the tilt kept from the side to straight down', () => {
    const o = new Orbit();
    // Down from the top view first, so a tilt up has room.
    o.drag(0, -60);
    const pitch = o.pitch;
    o.drag(10, 0);
    expect(o.yaw).toBeCloseTo(10 * TURN_PER_PX);
    expect(o.yaw).toBeLessThan(0);
    o.drag(0, 20);
    expect(o.pitch).toBeCloseTo(pitch + 20 * TILT_PER_PX);
    o.drag(0, 100000);
    expect(o.pitch).toBeCloseTo(rad(FREE_HIGHEST));
    o.drag(0, -100000);
    expect(o.pitch).toBeCloseTo(rad(FREE_LOWEST));
  });

  it('glides after a flick and slows down to a stop; a touch stops it', () => {
    const o = new Orbit();
    o.fling(0.002, 0);
    let moving = 0;
    while (o.step(16) && moving < 1000) moving++;
    expect(moving).toBeGreaterThan(5);
    expect(moving).toBeLessThan(1000);
    // A short glide: well under a turn.
    expect(o.yaw).toBeGreaterThan(0.2);
    expect(o.yaw).toBeLessThan(1);
    o.fling(0.002, 0.002);
    o.turn(0, 0);
    expect(o.step(16)).toBe(false);
  });

  it('starts in the top view and goes back to it facing north, the shorter way round', () => {
    const o = new Orbit();
    expect(o.pitch).toBeCloseTo(rad(TOP));
    expect(o.atTop).toBe(true);
    o.turn(2 * Math.PI * 3 + 0.4, -0.5);
    expect(o.atTop).toBe(false);
    o.reset();
    expect(o.yaw).toBeCloseTo(2 * Math.PI * 3);
    expect(o.pitch).toBeCloseTo(rad(TOP));
    expect(o.atTop).toBe(true);
  });

  it('goes to the top view and back to the view it left (the top bar and T)', () => {
    const o = new Orbit();
    // Already there with nowhere to go back to: it stays.
    o.toggleTop();
    expect(o.atTop).toBe(true);
    o.turn(Math.PI - 0.2, -0.6);
    const [yaw, pitch] = [o.yaw, o.pitch];
    o.toggleTop();
    expect(o.atTop).toBe(true);
    expect(o.yaw).toBeCloseTo(0);
    o.toggleTop();
    expect(o.yaw).toBeCloseTo(yaw);
    expect(o.pitch).toBeCloseTo(pitch);
  });

  it('turns with the right stick, either axis inverted when the player asks', () => {
    const [yaw, pitch] = stickTurn(1, -1, 100, false, false);
    // Right moves the camera right round the board (its turn grows), up raises it.
    expect(yaw).toBeGreaterThan(0);
    expect(pitch).toBeGreaterThan(0);
    expect(stickTurn(1, -1, 100, true, false)).toEqual([-yaw, pitch]);
    expect(stickTurn(1, -1, 100, false, true)).toEqual([yaw, -pitch]);
    expect(stickTurn(0, 0, 100, true, true).map(Math.abs)).toEqual([0, 0]);
  });
});

describe('which way the units look as the camera goes round', () => {
  const deg = (d: number) => rad(d);

  it('keeps the flat board facing seen from the south, mirrors every unit seen from the north', () => {
    const f = new Facing();
    f.update(deg(20), 0);
    expect(f.width(3, 4, 0)).toBe(1);
    const g = new Facing();
    // A board opened with the camera already round the far side: turned at once, no turn played.
    g.update(deg(180), 0);
    expect(g.width(3, 4, 0)).toBe(-1);
  });

  it('turns round past the quarter turn, not before, and not back until well past it the other way', () => {
    const f = new Facing();
    f.update(0, 0);
    let clock = 0;
    const at = (d: number) => {
      clock += 1000;
      f.update(deg(d), clock);
      return f.width(0, 0, clock + 1000);
    };
    expect(at(95)).toBe(1);
    expect(at(105)).toBe(-1);
    // Back a little before the quarter turn: no flicker.
    expect(at(85)).toBe(-1);
    expect(at(75)).toBe(1);
    // The other way round too.
    expect(at(-105)).toBe(-1);
    expect(at(-75)).toBe(1);
  });

  it('turns like a card: the width through 0, each unit a little after another, all done quickly', () => {
    const f = new Facing();
    f.update(0, 0);
    f.update(Math.PI, 1000);
    expect(f.width(0, 0, 1000)).toBe(1);
    expect(Math.abs(f.width(0, 0, 1000 + TURN_MS / 2))).toBeLessThan(1e-9);
    expect(f.width(0, 0, 1000 + TURN_MS)).toBe(-1);
    const later = [0, 1, 2, 3].map((x) => f.width(x, 0, 1000 + TURN_MS / 2));
    expect(new Set(later).size).toBeGreaterThan(1);
    for (let x = 0; x < 30; x++) for (let z = 0; z < 20; z++) expect(f.width(x, z, 1000 + 2 * TURN_MS)).toBe(-1);
  });
});

describe('where the units stand on their tile as the camera goes round', () => {
  const at = (yaw: number, ox: number, oz: number) => aroundTile(yaw, ox, oz, [0, 0]).map((v) => Math.round(v * 1e9) / 1e9 + 0);

  it('keeps the flat board place from the south, and the near edge of the tile from every side', () => {
    // A unit's feet by the south edge, its HP figure in the bottom right corner.
    expect(at(0, 0, 0.38)).toEqual([0, 0.38]);
    expect(at(0, 0.28, 0.38)).toEqual([0.28, 0.38]);
    // From the north the near edge is the north one, the screen's right the west.
    expect(at(Math.PI, 0, 0.38)).toEqual([0, -0.38]);
    expect(at(Math.PI, 0.28, 0.38)).toEqual([-0.28, -0.38]);
    // From the east (the camera east of its target) the near edge is the east one.
    expect(at(Math.PI / 2, 0, 0.38)).toEqual([0.38, 0]);
  });
});
