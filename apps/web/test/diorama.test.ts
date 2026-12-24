import { describe, expect, it } from 'vitest';
import { MathUtils, OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import type { TerrainId } from '@awm/engine';
import { projectBox, screenBox, Watched } from '../src/render/diorama/occlusion.js';
import { pickQuality } from '../src/render/diorama/quality.js';
import { liquidPixels } from '../src/render/diorama/ground.js';
import { buildRelief, heightAt, landLift, SUBDIVISIONS, TILE_PX, WATER_LEVEL } from '../src/render/diorama/relief.js';
import { groundAt, panFor, pickTile, placeCamera, poseFor, TOP, tileAt, type FlatView } from '../src/render/diorama/rig.js';
import { drawingTile, greedy, SKIRT, voxelize } from '../src/render/diorama/voxels.js';

/** A map from rows of letters: p plain, s sea, m mountain, r road, w wood. */
function map(rows: string[]): { w: number; h: number; terrains: TerrainId[]; water: Uint8Array } {
  const names: Record<string, TerrainId> = { p: 'plain', s: 'sea', m: 'mountain', r: 'road', w: 'wood' };
  const w = rows[0]!.length;
  const h = rows.length;
  const terrains = rows.join('').split('').map((c) => names[c]!);
  // Sea tiles show only water in their pictures.
  const water = new Uint8Array(w * TILE_PX * h * TILE_PX);
  for (let py = 0; py < h * TILE_PX; py++) for (let px = 0; px < w * TILE_PX; px++) water[py * w * TILE_PX + px] = terrains[Math.floor(py / TILE_PX) * w + Math.floor(px / TILE_PX)] === 'sea' ? 1 : 0;
  return { w, h, terrains, water };
}

describe('diorama relief', () => {
  it('lays plains flat, sinks roads a little, raises woods and mountains', () => {
    expect(landLift('plain')).toBe(0);
    expect(landLift('road')).toBeLessThan(0);
    expect(landLift('mountain')).toBeGreaterThan(landLift('wood'));
    const m = map(['ppppp', 'pmprp', 'ppppp']);
    const r = buildRelief(m.w, m.h, m.terrains, m.water);
    expect(r.cols).toBe(m.w * SUBDIVISIONS + 1);
    expect(heightAt(r, 0.5, 0.5)).toBe(0);
    expect(heightAt(r, 1.5, 1.5)).toBeGreaterThan(0.05);
    expect(heightAt(r, 3.5, 1.5)).toBeLessThan(0);
  });

  it('sinks the sea below the water, deeper away from the shore, and slopes the coast', () => {
    const m = map(['ppssssssssss', 'ppssssssssss', 'ppssssssssss']);
    const r = buildRelief(m.w, m.h, m.terrains, m.water);
    const shore = heightAt(r, 2.5, 1.5);
    const open = heightAt(r, 11, 1.5);
    expect(shore).toBeLessThan(WATER_LEVEL);
    expect(open).toBeLessThan(shore);
    // Between the beach and the water the ground goes down by steps no steeper than half a tile.
    expect(heightAt(r, 1.5, 1.5)).toBe(0);
    expect(heightAt(r, 2, 1.5)).toBeGreaterThan(shore);
    expect(heightAt(r, 2, 1.5)).toBeLessThan(0);
  });
});

describe('diorama water outline', () => {
  /**
   * A 6 x 5 map's water pixels as the pictures draw them: a river 10 pixels wide crossing to a mouth
   * in the sea (the east column), a pond one tile wide and one on the map's west side.
   */
  const width = 6;
  const height = 5;
  const pxW = width * TILE_PX;
  const pxH = height * TILE_PX;
  const water = new Uint8Array(pxW * pxH);
  const fill = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y < y1; y++) water.fill(1, y * pxW + x0, y * pxW + x1);
  };
  fill(0, 19, 80, 29);
  fill(80, 0, pxW, pxH);
  fill(35, 51, 45, 61);
  fill(0, 68, 7, 76);
  const terrains = new Array<TerrainId>(width * height).fill('plain');
  const relief = buildRelief(width, height, terrains, water);
  const centre = (i: number): [number, number] => [((i % pxW) + 0.5) / TILE_PX, (Math.floor(i / pxW) + 0.5) / TILE_PX];

  it('lays every water pixel under the surface, and no land further than the bank from it', () => {
    const near = (i: number) => {
      const [x, y] = [i % pxW, Math.floor(i / pxW)];
      for (let dy = -8; dy <= 8; dy++) for (let dx = -8; dx <= 8; dx++) if (water[(y + dy) * pxW + x + dx] && x + dx >= 0 && x + dx < pxW) return true;
      return false;
    };
    for (let i = 0; i < water.length; i++) {
      if (water[i]) expect(heightAt(relief, ...centre(i))).toBeLessThan(WATER_LEVEL);
      else if (!near(i)) expect(heightAt(relief, ...centre(i))).toBeGreaterThan(WATER_LEVEL);
    }
  });

  it('outlines the surface on the water pixels and counts the pixels from the shore', () => {
    for (let i = 0; i < water.length; i++) expect(relief.shore[i]! > 0).toBe(water[i] === 1);
    const at = (x: number, y: number) => relief.shore[y * pxW + x]!;
    expect([at(8, 19), at(8, 20), at(8, 23), at(8, 24), at(8, 28)]).toEqual([1, 2, 5, 5, 1]);
    // The map's side is not a shore: the pond against it goes on beyond.
    expect(at(0, 71)).toBe(at(0, 72));
    expect(at(0, 71)).toBeGreaterThan(at(6, 71));
  });
});

describe("the ground's sea and rivers", () => {
  /** The ground picture of `m` (RGBA), its plains in grass and its sea tiles in `sea`'s colours, alternating by pixel. */
  function picture(m: ReturnType<typeof map>, sea: number[]): Uint8ClampedArray {
    const pxW = m.w * TILE_PX;
    const d = new Uint8ClampedArray(pxW * m.h * TILE_PX * 4);
    for (let i = 0; i < pxW * m.h * TILE_PX; i++) {
      const [px, py] = [i % pxW, Math.floor(i / pxW)];
      const wet = m.terrains[Math.floor(py / TILE_PX) * m.w + Math.floor(px / TILE_PX)] === 'sea';
      const c = wet ? sea[(px + py) % sea.length]! : 0x58b030;
      d.set([c >> 16, (c >> 8) & 255, c & 255, 255], i * 4);
    }
    return d;
  }
  const m = map(['ppppp', 'pssss', 'pssss', 'pssss']);
  const state = { width: m.w, height: m.h, tiles: m.terrains.map((terrain) => ({ terrain, owner: null, capturePoints: 20, hp: 0 })) };

  it('finds the water where the sea tiles show it', () => {
    const liquid = liquidPixels(picture(m, [0x3a78d0, 0x63a9ee, 0xf0f8f8]), state);
    expect(liquid.lava).toBe(false);
    expect(Array.from(liquid.pixels)).toEqual(Array.from(m.water));
  });

  it('drops the stray pixels of a shore the pictures share with the water', () => {
    const d = picture(m, [0x3a78d0]);
    const pxW = m.w * TILE_PX;
    // A dotted line of water's colour on the sand of a coast tile, a speck of another colour in the water.
    const stray = [TILE_PX * pxW + 4, TILE_PX * pxW + 7];
    const speck = (2 * TILE_PX + 8) * pxW + 3 * TILE_PX;
    for (const i of stray) d.set([0x3a, 0x78, 0xd0], i * 4);
    d.set([1, 2, 3], speck * 4);
    const coast = { ...state, tiles: state.tiles.map((t, i) => (i === m.w ? { ...t, terrain: 'shoal' as const } : t)) };
    expect(Array.from(liquidPixels(d, coast).pixels)).toEqual(Array.from(m.water));
  });

  it("tells Dual Strike's wasteland lava from water (it must not sink under the water's surface)", () => {
    // The wasteland's sea: bright and dark reds, a few dark crust pixels.
    const liquid = liquidPixels(picture(m, [0xf88830, 0xd04018, 0x902010, 0x302020]), state);
    expect(liquid.lava).toBe(true);
    expect(Array.from(liquid.pixels)).toEqual(Array.from(m.water));
  });
});

describe('diorama camera', () => {
  // Zoomed in: the screen shows part of the board (100 pixels per tile on a 20 x 20 map).
  const view: FlatView = { x: -575, y: -470, tile: 100, fitTile: 30, viewW: 1000, viewH: 800, insetTop: 0, insetBottom: 0, mapW: 20, mapH: 20 };
  const pitch = MathUtils.degToRad(54);
  const film = (v: FlatView, yaw: number, p = pitch) => {
    const camera = new PerspectiveCamera();
    const pose = poseFor(v, yaw, p);
    placeCamera(camera, pose, v);
    return { camera, pose };
  };

  it('looks at the ground point the flat board shows in the middle, a tile there as wide as its scale, far tiles nearly as wide', () => {
    const { camera, pose } = film(view, 0);
    expect(pose.tx).toBeCloseTo((500 + 575) / 100);
    expect(pose.tz).toBeCloseTo((400 + 470) / 100);
    // A landscape screen: closer than the flat board (the tilted board is shorter).
    expect(pose.scale).toBeGreaterThan(view.tile);
    const px = (x: number, z: number) => (new Vector3(x, 0, z).project(camera).x * 0.5 + 0.5) * view.viewW;
    expect(px(pose.tx + 0.5, pose.tz) - px(pose.tx - 0.5, pose.tz)).toBeCloseTo(pose.scale, 0);
    // A long lens: four rows further back, a tile is still nine tenths as wide.
    expect(px(pose.tx + 0.5, pose.tz - 4) - px(pose.tx - 0.5, pose.tz - 4)).toBeGreaterThan(0.9 * pose.scale);
  });

  it('shows a board the flat camera frames whole between the bars, its front side and its peaks in the picture', () => {
    const whole = { ...view, tile: 30, x: 200, y: 100 };
    const fit = film(whole, 0).pose;
    expect(fit.tx).toBeCloseTo(10);
    // The whole board, its front side and its far peaks fit the screen's height.
    expect(fit.scale * (20 * Math.sin(pitch) + 2.5 * Math.cos(pitch))).toBeLessThanOrEqual(whole.viewH);
    // Tilted, it looks a little nearer than the board's middle: the block's front side shows below the board.
    expect(fit.tz - 10).toBeCloseTo((1.1 / Math.tan(pitch) + 0.05) / 2);
    expect(film(whole, 0, MathUtils.degToRad(TOP)).pose.tz).toBeCloseTo(10);
    // Between the interface's bars, even looking straight down.
    const barred = { ...whole, y: 120, insetTop: 60, insetBottom: 20 };
    for (const p of [pitch, MathUtils.degToRad(TOP)]) {
      const { camera } = film(barred, 0, p);
      const row = (x: number, y: number, z: number) => (1 - new Vector3(x, y, z).project(camera).y) * 0.5 * barred.viewH;
      expect(row(10, 0, 0)).toBeGreaterThanOrEqual(barred.insetTop);
      expect(row(10, -1.1, 20)).toBeLessThanOrEqual(barred.viewH - barred.insetBottom);
    }
    // A phone upright, at the flat board's farthest zoom: the whole width shows.
    const phone: FlatView = { ...view, viewW: 393, viewH: 852, tile: 21.3, fitTile: 21.3, x: -16.5, y: 200 };
    const p = film(phone, 0).pose;
    expect(p.scale * phone.mapW).toBeLessThan(phone.viewW);
    expect(p.tx).toBeCloseTo(10);
  });

  it('follows the flat camera to its limits: a corner of the board pulled to the middle of the free area shows there, however the board is turned', () => {
    const barred = { ...view, insetTop: 60, insetBottom: 20 };
    const mid = (60 + 800 - 20) / 2;
    for (const yaw of [0, 0.7, Math.PI]) {
      // The flat camera's two far limits (`Camera.clamp`): the map's first corner in the middle, then its last.
      for (const [x, y, corner] of [[500, mid, 0], [500 - 2000, mid - 2000, 20]] as const) {
        const { camera, pose } = film({ ...barred, x, y }, yaw);
        expect([pose.tx, pose.tz]).toEqual([corner, corner]);
        const at = new Vector3(corner, 0, corner).project(camera);
        expect((at.x * 0.5 + 0.5) * barred.viewW).toBeCloseTo(500, 3);
        expect((1 - at.y) * 0.5 * barred.viewH).toBeCloseTo(mid, 3);
      }
    }
    // A whole board moves as far for the same drag: what it rests on does not depend on where it is.
    const whole = { ...view, tile: 30, x: 200, y: 100 };
    const [rest, dragged] = [film(whole, 0.7).pose, film({ ...whole, x: 200 - 90, y: 100 + 60 }, 0.7).pose];
    expect(dragged.tx - rest.tx).toBeCloseTo(3);
    expect(dragged.tz - rest.tz).toBeCloseTo(-2);
  });

  it('finds the tile under a point of the screen, the middle one first', () => {
    const { camera, pose } = film(view, 0.3);
    const [x, z] = groundAt(camera, view.viewW, view.viewH, 500, 400)!;
    expect(x).toBeCloseTo(pose.tx, 5);
    expect(z).toBeCloseTo(pose.tz, 5);
    expect(tileAt(x, z, 20, 20)).toEqual([Math.floor(pose.tx), Math.floor(pose.tz)]);
    // Lower on the screen is nearer the camera (further south when the view is not turned).
    const flat = film(view, 0).camera;
    expect(groundAt(flat, view.viewW, view.viewH, 500, 700)![1]).toBeGreaterThan(pose.tz);
    expect(tileAt(-0.5, 3, 20, 20)).toBeNull();
  });

  it('picks the tile of what stands highest along the ray: a tap on a peak finds its mountain', () => {
    const { camera } = film(view, 0);
    const ground = () => 0;
    const onGround = pickTile(camera, view.viewW, view.viewH, 500, 300, 20, 20, ground)!;
    expect(onGround).toEqual(tileAt(...groundAt(camera, view.viewW, view.viewH, 500, 300)!, 20, 20));
    // A tile-high block on the tile just south of the one the ground shows there: the ray meets it first.
    const [bx, bz] = [onGround[0], onGround[1] + 1];
    const block = (x: number, z: number) => (Math.floor(x) === bx && Math.floor(z) === bz ? 1 : 0);
    expect(pickTile(camera, view.viewW, view.viewH, 500, 300, 20, 20, block)).toEqual([bx, bz]);
    expect(pickTile(camera, view.viewW, view.viewH, -40000, 300, 20, 20, ground)).toBeNull();
  });

  it('pans the ground under the finger, the view turned or not, at every tilt', () => {
    // A phone upright too: the width limits the fit, a tile is filmed a little smaller.
    const phone: FlatView = { ...view, viewW: 393, viewH: 852, fitTile: 21.3 };
    for (const [v, yaw, p] of [[view, 0, pitch], [view, 0.4, pitch], [view, 0.2, MathUtils.degToRad(TOP)], [phone, 0.3, pitch]] as const) {
      const { camera, pose } = film(v, yaw, p);
      const before = groundAt(camera, v.viewW, v.viewH, 200, 400)!;
      const [px, py] = panFor(30, 20, pose, v.tile);
      const after = film({ ...v, x: v.x + px, y: v.y + py }, yaw, p).camera;
      // The point that was in the middle is now where the finger went (the lens is long, not parallel: nearly).
      const moved = groundAt(after, v.viewW, v.viewH, 230, 420)!;
      expect(moved[0]).toBeCloseTo(before[0], 1);
      expect(moved[1]).toBeCloseTo(before[1], 1);
    }
  });

  it('picks a lighter quality on phones', () => {
    expect(pickQuality(1280, 800, false).shadowMap).toBe(2048);
    expect(pickQuality(393, 852, true).shadowMap).toBeLessThan(2048);
    expect(pickQuality(852, 393, false).particles).toBeLessThan(1);
  });
});

/** A drawing from rows of letters (bottom row last): '.' transparent, else a colour per letter. */
function drawing(rows: string[]): { rgba: Uint8ClampedArray; w: number; h: number } {
  const w = rows[0]!.length;
  const h = rows.length;
  const rgba = new Uint8ClampedArray(w * h * 4);
  rows.forEach((row, y) =>
    [...row].forEach((c, x) => {
      if (c === '.') return;
      rgba.set([c.charCodeAt(0), 40, 200, 255], (y * w + x) * 4);
    }),
  );
  return { rgba, w, h };
}

describe('scenery voxels', () => {
  it('merges faces of one colour into rectangles', () => {
    const mask = Int32Array.from([1, 1, 2, 1, 1, 2, 0, 0, 2]);
    const rects: number[][] = [];
    greedy(mask, 3, 3, (...r) => rects.push(r));
    expect(rects).toEqual([[0, 0, 2, 2, 1], [2, 0, 3, 3, 2]]);
    expect([...mask].every((k) => k === 0)).toBe(true);
  });

  it('makes a building a box: its facade a little over half a tile tall, its roof the rest of its drawing, inside its tile', () => {
    // 16 wide, 20 tall, all of one colour but the top rows (the roof's edge).
    const rows = [...Array.from({ length: 4 }, () => 'r'.repeat(16)), ...Array.from({ length: 16 }, () => 'w'.repeat(16))];
    const { rgba, w, h } = drawing(rows);
    const m = voxelize(rgba, w, h, 'building');
    expect(m.height).toBeCloseTo(0.575);
    for (let i = 0; i < m.positions.length; i += 3) {
      expect(m.positions[i]).toBeGreaterThanOrEqual(0);
      expect(m.positions[i]).toBeLessThanOrEqual(1);
      expect(m.positions[i + 1]).toBeGreaterThanOrEqual(-SKIRT);
      expect(m.positions[i + 2]).toBeLessThanOrEqual(0);
      expect(m.positions[i + 2]).toBeGreaterThanOrEqual(-1);
    }
    // A box of one colour per face: few triangles; its top shows the drawing's top row's colour.
    expect(m.indices.length / 3).toBeLessThan(40);
    expect(m.tops[0]).toBeCloseTo(0.575);
  });

  it('makes a mountain a cone: highest in the middle of its tile, lower and narrower to the sides', () => {
    const rows: string[] = [];
    // A triangle 16 wide at its foot, 12 rows above the middle line.
    for (let y = 0; y < 20; y++) {
      const half = Math.min(8, Math.ceil((y + 1) / 2.5));
      rows.push('.'.repeat(8 - half) + 'm'.repeat(half * 2) + '.'.repeat(8 - half));
    }
    const { rgba, w, h } = drawing(rows);
    const m = voxelize(rgba, w, h, 'mountain');
    expect(m.height).toBeGreaterThan(1.2);
    expect(m.height).toBeLessThan(1.6);
    const top = (x: number, z: number) => m.tops[z * m.width + x]!;
    expect(top(8, 8)).toBeCloseTo(m.height);
    expect(top(8, 2)).toBeLessThan(top(8, 8));
    expect(top(1, 8)).toBeLessThan(top(8, 8));
    // Its far slope mirrors its near one.
    expect(top(8, 12)).toBeCloseTo(top(8, 4));
  });

  it('builds every side of a volume, the north one too (the camera goes round)', () => {
    const { rgba, w, h } = drawing(Array.from({ length: 20 }, () => 'b'.repeat(16)));
    const m = voxelize(rgba, w, h, 'building');
    const facing = (axis: number, sign: number) => {
      let n = 0;
      for (let i = 0; i < m.indices.length; i++) if (m.normals[m.indices[i]! * 3 + axis]! * sign > 0.5) n++;
      return n;
    };
    for (const [axis, sign] of [[0, 1], [0, -1], [1, 1], [2, 1], [2, -1]] as const) expect(facing(axis, sign)).toBeGreaterThan(0);
  });

  it('puts a drawing on the tile its bottom-left pixel stands on, despite a zoom that is not a whole number', () => {
    // 64 / 3 pixels per tile: a drawing 2 tiles tall standing on row 13 ends a hair past 14.
    const size = 64 / 3;
    const top = 12 * size;
    const front = (top + 32 * (size / 16)) / size;
    expect(Math.ceil(front) - 1).not.toBe(13);
    expect(drawingTile(5, front, 1)).toEqual([5, 13]);
    expect(drawingTile(4.9999999, 14, 1)).toEqual([5, 13]);
    expect(drawingTile(5.0000001, 14, 2)).toEqual([5, 13]);
  });

  it('keeps a drawing wider than its footprint on it, at the west edge of the map too', () => {
    // Dual Strike's Black Cannon: 64 pixels wide, centred on 3 tiles.
    expect(drawingTile(-0.5, 13, 4)).toEqual([1, 12]);
    expect(drawingTile(16.5, 13, 4)).toEqual([18, 12]);
  });

  it('leaves out the painted shadow and the transparent pixels', () => {
    const { rgba, w, h } = drawing(['..', 'ss']);
    const shadow = [rgba[8]!, rgba[9]!, rgba[10]!] as const;
    expect(voxelize(rgba, w, h, 'building', [shadow]).indices.length).toBe(0);
    expect(voxelize(rgba, w, h, 'building').indices.length).toBeGreaterThan(0);
  });
});

describe('what the scenery hides', () => {
  it('fades what covers enough of a thing in front of it, not what stands behind it or on its own tile', () => {
    const camera = new OrthographicCamera(-10, 10, 10, -10, 1, 100);
    camera.position.set(0, 0, 50);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const vp = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse).elements;
    const watched = new Watched();
    watched.begin();
    const target = projectBox(vp, -1, -1, 0, 1, 1, 0, screenBox());
    Object.assign(watched.add(target.near, 7, 0.3), target);
    const front = projectBox(vp, -1, -1, 2, 1, 1, 3, screenBox());
    const behind = projectBox(vp, -1, -1, -3, 1, 1, -2, screenBox());
    const aside = projectBox(vp, 0.8, -1, 2, 3, 1, 3, screenBox());
    expect(watched.hiddenBy(front, 3)).toBe(true);
    expect(watched.hiddenBy(front, 7)).toBe(false);
    expect(watched.hiddenBy(behind, 3)).toBe(false);
    expect(watched.hiddenBy(aside, 3)).toBe(false);
  });
});
