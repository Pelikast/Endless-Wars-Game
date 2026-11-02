import { describe, expect, it } from 'vitest';
import { MathUtils, OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import type { TerrainId } from '@awm/engine';
import { projectBox, screenBox, Watched } from '../src/render/diorama/occlusion.js';
import { pickQuality } from '../src/render/diorama/quality.js';
import { buildRelief, heightAt, landLift, SUBDIVISIONS, TILE_PX, WATER_LEVEL } from '../src/render/diorama/relief.js';
import { groundAt, panFor, pickTile, placeCamera, poseFor, TOP, tileAt, type FlatView } from '../src/render/diorama/rig.js';
import { drawingTile, greedy, SKIRT, voxelize, voxelizeTrees } from '../src/render/diorama/voxels.js';
import { asideOffset, easeAside, raiseAmongTrees } from '../src/render/diorama/aside.js';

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

  it('keeps the board on the screen: centred when it fits, stopped at its edges when it does not', () => {
    const whole = { ...view, tile: 30, x: 200, y: 100 };
    const fit = film(whole, 0).pose;
    expect(fit.tx).toBeCloseTo(10);
    // The whole board, its front side and its far peaks fit the screen's height.
    expect(fit.scale * (20 * Math.sin(pitch) + 2.5 * Math.cos(pitch))).toBeLessThanOrEqual(whole.viewH);
    // Between the interface's bars, even looking straight down.
    const barred = { ...whole, insetTop: 60, insetBottom: 20 };
    for (const p of [pitch, MathUtils.degToRad(TOP)]) {
      const { camera } = film(barred, 0, p);
      const row = (x: number, y: number, z: number) => (1 - new Vector3(x, y, z).project(camera).y) * 0.5 * barred.viewH;
      expect(row(10, 0, 0)).toBeGreaterThanOrEqual(barred.insetTop);
      expect(row(10, -1.1, 20)).toBeLessThanOrEqual(barred.viewH - barred.insetBottom);
    }
    // Panned off the board's edge, a close view stops so the board fills the screen.
    const off = film({ ...view, x: 300 }, 0).pose;
    expect(off.tx).toBeCloseTo(view.viewW / 2 / off.scale);
    // A phone upright, at the flat board's farthest zoom: the whole width shows.
    const phone: FlatView = { ...view, viewW: 393, viewH: 852, tile: 21.3, fitTile: 21.3, x: -20, y: 200 };
    const p = film(phone, 0).pose;
    expect(p.scale * phone.mapW).toBeLessThan(phone.viewW);
    expect(p.tx).toBeCloseTo(10);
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

  it('reads a wood as its two trees, which side by side are the whole wood', () => {
    // Two crowns, the left one taller, a gap between them.
    const rows = [
      '..t.............',
      '.ttt......u.....',
      '.ttt.....uuu....',
      'ttttt...uuuuu...',
      'ttttt...uuuuu...',
      '.ttt.....uuu....',
      '..t.......u.....',
      '..t.......u.....',
    ];
    const { rgba, w, h } = drawing(rows);
    const whole = voxelize(rgba, w, h, 'wood');
    const trees = voxelizeTrees(rgba, w, h);
    expect(trees).not.toBeNull();
    const [west, east] = trees!;
    // Each tree is its own columns, cut in the gap; together they stand exactly as the whole.
    expect(whole.tops.every((t, i) => t === west.tops[i]! + east.tops[i]!)).toBe(true);
    const columns = (m: typeof whole) => new Set([...m.tops.keys()].filter((i) => m.tops[i]! > 0).map((i) => i % w));
    expect(Math.max(...columns(west))).toBeLessThan(Math.min(...columns(east)));
    expect(columns(west).has(2)).toBe(true);
    expect(columns(east).has(10)).toBe(true);
    // A single crown is not parted.
    const one = drawing(['....tttt........', '...tttttt.......', '....tttt........', '......t.........']);
    expect(voxelizeTrees(one.rgba, one.w, one.h)).toBeNull();
  });

  it('puts a drawing on the tile its bottom-left pixel stands on, despite a zoom that is not a whole number', () => {
    // 64 / 3 pixels per tile: a drawing 2 tiles tall standing on row 13 ends a hair past 14.
    const size = 64 / 3;
    const top = 12 * size;
    const front = (top + 32 * (size / 16)) / size;
    expect(Math.ceil(front) - 1).not.toBe(13);
    expect(drawingTile(5, front)).toEqual([5, 13]);
    expect(drawingTile(4.9999999, 14)).toEqual([5, 13]);
  });

    it('leaves out the painted shadow and the transparent pixels', () => {
    const { rgba, w, h } = drawing(['..', 'ss']);
    const shadow = [rgba[8]!, rgba[9]!, rgba[10]!] as const;
    expect(voxelize(rgba, w, h, 'building', shadow).indices.length).toBe(0);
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

describe('the scenery of a unit\'s tile standing aside', () => {
  const step = (yaw: number, turn: number, kind: 'wood' | 'mountain' | 'building', piece: -1 | 0 | 1) => asideOffset(kind, piece, 1, yaw, turn, [0, 0]);

  it('parts a wood\'s trees to either side of the screen, a little back, from every side, swapping with the units', () => {
    const [wx, wz] = step(0, 1, 'wood', -1);
    const [ex, ez] = step(0, 1, 'wood', 1);
    // From the south: the west tree further west, the east one further east, both north (away).
    expect(wx).toBeLessThan(-0.2);
    expect(ex).toBeGreaterThan(0.2);
    expect(wz).toBeLessThan(0);
    expect(ez).toBeCloseTo(wz);
    // From the north, the units turned round: each tree is still on its own side, now away to the south.
    const [nx, nz] = step(Math.PI, -1, 'wood', -1);
    expect(nx).toBeCloseTo(wx);
    expect(nz).toBeCloseTo(-wz);
    // Half way through the units' turn, the trees pass behind the unit.
    expect(step(Math.PI, 0, 'wood', -1)[0]).toBeCloseTo(0);
  });

  it('steps a mountain or a building back, away from the camera, and leaves what no unit stands on in place', () => {
    const [mx, mz] = step(0, 1, 'mountain', 0);
    expect(mx).toBeCloseTo(0);
    expect(mz).toBeLessThan(-0.4);
    const [ex] = step(Math.PI / 2, 1, 'building', 0);
    expect(ex).toBeLessThan(-0.3);
    expect(asideOffset('mountain', 0, 0, 1, 1, [0, 0]).map((v) => Math.abs(v))).toEqual([0, 0]);
  });

  it('eases aside and back, and lowers the depth of a unit among parted trees', () => {
    let part = 0;
    for (let t = 0; t < 10; t++) part = easeAside(part, 1, 16);
    expect(part).toBeGreaterThan(0.6);
    expect(part).toBeLessThan(1);
    for (let t = 0; t < 100; t++) part = easeAside(part, 1, 16);
    expect(part).toBe(1);
    for (let t = 0; t < 100; t++) part = easeAside(part, 0, 16);
    expect(part).toBe(0);
    expect(raiseAmongTrees(1.6, 0)).toBe(1.6);
    expect(raiseAmongTrees(1.6, 1)).toBeLessThan(0.5);
  });
});
