import { describe, expect, it } from 'vitest';
import type { GameState, TerrainId } from '@awm/engine';
import { Camera } from '../src/render/camera.js';
import { followed, startFocus, type FocusBoard } from '../src/game/focus.js';

/** A board's camera on a screen of `w` x `h` CSS pixels, its interface's bars as measured on a phone; tiles of 16 art pixels. */
function camera(mapW: number, mapH: number, w: number, h: number, dpr: number, bars: [number, number] = [57, 33]): Camera {
  const cam = new Camera(dpr, mapW, mapH, 16);
  [cam.insetTop, cam.insetBottom] = bars;
  cam.resize(w, h, dpr);
  return cam;
}

/** The free area between the bars and how much of it the map covers. */
const freeTop = (cam: Camera) => cam.insetTop;
const freeBottom = (cam: Camera) => cam.viewH - cam.insetBottom;

describe('board camera: how a map is framed', () => {
  it('starts close on a phone held upright: tiles a finger can hit, scrolling around the focus', () => {
    // "It's War!" (19 x 12) on an iPhone 15: the whole map would get 16-pixel tiles (2.5 mm).
    const cam = camera(19, 12, 393, 852, 3);
    expect(cam.fitTileDev / 3).toBe(16);
    cam.show('close', [2, 6]);
    // Whole device pixels per art pixel (8), at least 40 CSS pixels.
    expect(cam.tileDev).toBe(128);
    expect(cam.tile).toBeGreaterThanOrEqual(40);
    // Wider than the screen: it scrolls, snug against the map's left edge (no band before it).
    expect(19 * cam.tile).toBeGreaterThan(393);
    expect(cam.x).toBe(0);
    // Its 12 rows fit the free height: centred between the bars.
    const top = cam.y - freeTop(cam);
    const bottom = freeBottom(cam) - (cam.y + 12 * cam.tile);
    expect(Math.abs(top - bottom)).toBeLessThanOrEqual(1);
    expect(cam.whole).toBe(false);
    expect(cam.canToggle).toBe(true);
  });

  it('puts the focus in the middle of the free area when the map scrolls both ways', () => {
    const cam = camera(30, 20, 393, 852, 3);
    cam.show('close', [15, 10]);
    const mid = cam.tileRect(15, 10);
    expect((mid.left + mid.right) / 2).toBeCloseTo(393 / 2, 0);
    expect((mid.top + mid.bottom) / 2).toBeCloseTo((57 + 852 - 33) / 2, 0);
    // Near a corner, the view stops at the map's edges.
    cam.show('close', [29, 19]);
    expect(cam.x + 30 * cam.tile).toBeCloseTo(393, 5);
    expect(cam.y + 20 * cam.tile).toBeCloseTo(852 - 33, 5);
  });

  it('turned sideways, scrolls along the short side only', () => {
    const cam = camera(19, 12, 852, 393, 3, [57, 35]);
    cam.show('close', [2, 10]);
    expect(cam.tile).toBeCloseTo(128 / 3, 6);
    expect(cam.x).toBeCloseTo((852 - 19 * cam.tile) / 2, 0);
    expect(cam.y + 12 * cam.tile).toBeCloseTo(393 - 35, 5);
  });

  it('shows a map whole when it fits at a finger size or more', () => {
    const cam = camera(8, 8, 393, 852, 3);
    cam.show('close', [0, 0]);
    expect(cam.tileDev).toBe(cam.fitTileDev);
    expect(cam.tile).toBeGreaterThan(40);
    expect(cam.x).toBeCloseTo((393 - 8 * cam.tile) / 2, 0);
    // Nothing to switch: the control hides.
    expect(cam.canToggle).toBe(false);
  });

  it('shows any map whole, even below the closest a pinch otherwise allows', () => {
    // Royal Channel (39 x 30) upright: about 10 pixels a tile, on whole device pixels.
    const cam = camera(39, 30, 393, 852, 3);
    cam.show('whole', [0, 0]);
    expect(cam.tileDev % 16).toBe(0);
    expect(39 * cam.tile).toBeLessThanOrEqual(393);
    expect(cam.y).toBeGreaterThanOrEqual(57);
    expect(cam.y + 30 * cam.tile).toBeLessThanOrEqual(852 - 33);
    expect(cam.minTileDev).toBeLessThanOrEqual(cam.fitTileDev);
  });

  it('switches to the whole map and back to the zoom the player pinched to', () => {
    const cam = camera(30, 20, 393, 852, 3);
    cam.show('close', [10, 10]);
    cam.zoomAt(1.4, 196, 400);
    const pinched = cam.tileDev;
    expect(cam.whole).toBe(false);
    cam.toggle([10, 10]);
    expect(cam.whole).toBe(true);
    expect(cam.tileDev).toBe(cam.fitTileDev);
    cam.toggle([10, 10]);
    expect(cam.tileDev).toBeCloseTo(pinched, 6);
  });

  it('keeps the whole map framed when the phone turns', () => {
    const cam = camera(19, 12, 393, 852, 3);
    cam.show('whole', [0, 0]);
    cam.resize(852, 393, 3);
    expect(cam.tileDev).toBe(cam.fitTileDev);
    expect(cam.y).toBeGreaterThanOrEqual(57);
    expect(cam.y + 12 * cam.tile).toBeLessThanOrEqual(393 - 33);
    // A pinch leaves the whole view: a turn keeps that zoom.
    cam.zoomAt(2, 400, 200);
    const zoom = cam.tile;
    cam.resize(393, 852, 3);
    expect(cam.tile).toBeCloseTo(zoom, 6);
  });

  it('picks the art scale nearest above a fingertip on the usual pixel densities', () => {
    expect(camera(19, 12, 393, 852, 3).fingerTileDev / 3).toBeCloseTo(42.67, 2);
    expect(camera(19, 12, 393, 852, 2).fingerTileDev / 2).toBe(40);
    expect(camera(19, 12, 393, 852, 2.625).fingerTileDev / 2.625).toBeCloseTo(42.67, 2);
    expect(camera(19, 12, 1280, 800, 1).fingerTileDev).toBe(48);
  });

  it('leaves a desktop as it was: the whole map, and no control when it fits at 48 pixels', () => {
    const cam = camera(19, 12, 1280, 800, 1, [57, 34]);
    cam.fit();
    expect(cam.tile).toBe(48);
    expect(cam.canToggle).toBe(false);
  });

  it('keeps clear of the screen sides (notch, rounded corners) when they are set', () => {
    const cam = camera(19, 12, 852, 393, 3, [57, 35]);
    cam.insetLeft = 47;
    cam.insetRight = 47;
    cam.show('close', [0, 0]);
    expect(cam.x).toBeGreaterThanOrEqual(47);
    cam.ensureVisible(18, 0, 0);
    expect(cam.tileRect(18, 0).right).toBeLessThanOrEqual(852 - 47 + 1e-6);
  });

  it('lets each corner of the map be pulled as far as the middle of the free area, and no farther', () => {
    // AW2 "Cleanup"-sized (16 x 15) on an iPhone 15, close; then a map the screen holds whole, which moves as far.
    const mid = (57 + 852 - 33) / 2;
    for (const [w, h] of [[16, 15], [8, 8]] as const) {
      const cam = camera(w, h, 393, 852, 3);
      cam.show('close', [w / 2, h / 2]);
      for (const [dx, dy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
        cam.pan(dx * 10000, dy * 10000);
        // Pulled right and down, the top-left corner stops in the middle; pulled left and up, the bottom-right one.
        const corner = cam.tileRect(dx > 0 ? 0 : w - 1, dy > 0 ? 0 : h - 1);
        expect(dx > 0 ? corner.left : corner.right).toBeCloseTo(393 / 2, 0);
        expect(dy > 0 ? corner.top : corner.bottom).toBeCloseTo(mid, 0);
      }
      // Short of that, the board goes where the finger takes it.
      const [x, y] = [cam.x, cam.y];
      cam.pan(60, 90);
      expect(cam.x - x).toBeCloseTo(60, 6);
      expect(cam.y - y).toBeCloseTo(90, 6);
    }
  });

  it('frames the whole map again when the screen turns, wherever it was dragged', () => {
    const cam = camera(19, 12, 393, 852, 3);
    cam.fit();
    cam.pan(-150, 300);
    expect(cam.whole).toBe(true);
    cam.resize(852, 393, 3);
    expect(cam.x).toBeCloseTo((852 - 19 * cam.tile) / 2, 0);
    expect(cam.y).toBeCloseTo(57 + (393 - 57 - 33 - 12 * cam.tile) / 2, 0);
  });
});

describe('where a game starts the camera', () => {
  const board = (w: number, h: number, units: [number, number, number][], owned: [number, number, number, TerrainId][] = []): FocusBoard => {
    const tiles = Array.from({ length: w * h }, () => ({ terrain: 'sea' as TerrainId, owner: null as number | null }));
    for (const [x, y, owner, terrain] of owned) tiles[y * w + x] = { terrain, owner };
    return { width: w, height: h, tiles, units: units.map(([x, y, owner]) => ({ x, y, owner, carriedBy: null })) };
  };

  it('stands on the unit nearest the middle of the army, never on the sea between two islands', () => {
    const s = board(20, 10, [[1, 1, 0], [2, 1, 0], [17, 8, 0], [18, 8, 0], [10, 5, 1]], [[1, 2, 0, 'hq']]);
    const at = startFocus(s, 0);
    // The army's middle is (7.8, 4): sea; the focus is one of its own tiles.
    expect([[1, 1], [2, 1], [17, 8], [18, 8], [1, 2]]).toContainEqual(at);
    expect(at).toEqual([2, 1]);
  });

  it('falls back on the HQ, then the properties, then the map middle', () => {
    expect(startFocus(board(10, 10, [], [[7, 7, 0, 'hq'], [1, 1, 0, 'city']]), 0)).toEqual([7, 7]);
    expect(startFocus(board(10, 10, [], [[1, 1, 0, 'city'], [3, 1, 1, 'hq']]), 0)).toEqual([1, 1]);
    expect(startFocus(board(10, 6, []), 0)).toEqual([5, 3]);
  });
});

describe('what the camera follows of the computer', () => {
  const s = { width: 4, height: 1, units: [] } as Pick<GameState, 'width' | 'height' | 'units'> as GameState;
  const then = { type: 'wait' } as const;

  it('follows a move to its end and keeps its start, a build to its base', () => {
    expect(followed(s, [1, 1, 1, 1], { type: 'move', unit: 1, path: [[0, 0], [1, 0], [2, 0]], then })).toEqual({ at: [2, 0], from: [0, 0] });
    expect(followed(s, [1, 1, 1, 1], { type: 'build', x: 3, y: 0, unitType: 'infantry' })).toEqual({ at: [3, 0], from: null });
  });

  it('shows nothing the human does not see in fog', () => {
    expect(followed(s, [1, 1, 0, 1], { type: 'move', unit: 1, path: [[0, 0], [1, 0], [2, 0]], then })).toBeNull();
    expect(followed(s, [0, 1, 1, 1], { type: 'move', unit: 1, path: [[0, 0], [1, 0], [2, 0]], then })).toEqual({ at: [2, 0], from: null });
  });
});
