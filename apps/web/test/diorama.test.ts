import { describe, expect, it } from 'vitest';
import { PerspectiveCamera } from 'three';
import type { TerrainId } from '@awm/engine';
import { pickQuality } from '../src/render/diorama/quality.js';
import { buildRelief, heightAt, landLift, SUBDIVISIONS, TILE_PX, WATER_LEVEL } from '../src/render/diorama/relief.js';
import { closerFor, groundAt, panFor, placeCamera, poseFor, tileAt, type FlatView } from '../src/render/diorama/rig.js';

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
    expect(heightAt(r, 1.5, 1.5)).toBeGreaterThan(0.2);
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
  const view: FlatView = { x: 100, y: 50, tile: 40, viewW: 1000, viewH: 800, insetTop: 0, insetBottom: 0, mapW: 20, mapH: 20 };

  it('looks at the ground point the flat board shows in the middle', () => {
    const pose = poseFor(view, 0);
    expect(pose.tx).toBeCloseTo((500 - 100) / 40);
    expect(pose.tz).toBeCloseTo((400 - 50) / 40);
  });

  it('finds the tile under a point of the screen, the middle one first', () => {
    const camera = new PerspectiveCamera();
    const pose = poseFor(view, 0.3);
    placeCamera(camera, pose, view);
    const [x, z] = groundAt(camera, view.viewW, view.viewH, 500, 400)!;
    expect(x).toBeCloseTo(pose.tx, 5);
    expect(z).toBeCloseTo(pose.tz, 5);
    expect(tileAt(x, z, 20, 20)).toEqual([Math.floor(pose.tx), Math.floor(pose.tz)]);
    // Lower on the screen is nearer the camera (further south when the view is not turned).
    placeCamera(camera, poseFor(view, 0), view);
    expect(groundAt(camera, view.viewW, view.viewH, 500, 700)![1]).toBeGreaterThan(pose.tz);
    expect(tileAt(-0.5, 3, 20, 20)).toBeNull();
  });

  it('pans the ground under the finger, the view turned or not', () => {
    const camera = new PerspectiveCamera();
    for (const yaw of [0, 0.4]) {
      const pose = poseFor(view, yaw);
      placeCamera(camera, pose, view);
      const before = groundAt(camera, view.viewW, view.viewH, 500, 400)!;
      const [px, py] = panFor(30, 20, pose);
      const after = poseFor({ ...view, x: view.x + px, y: view.y + py }, yaw);
      placeCamera(camera, after, view);
      // The point that was in the middle is now where the finger went.
      const moved = groundAt(camera, view.viewW, view.viewH, 530, 420)!;
      expect(moved[0]).toBeCloseTo(before[0], 1);
      expect(moved[1]).toBeCloseTo(before[1], 1);
    }
  });

  it('films closer where the height of the board limits the fit (the tilt foreshortens it), farther where its width does', () => {
    expect(closerFor(view)).toBeLessThan(1);
    expect(closerFor({ ...view, viewW: 393, viewH: 852 })).toBeGreaterThan(1);
  });

  it('picks a lighter quality on phones', () => {
    expect(pickQuality(1280, 800, false).shadowMap).toBe(2048);
    expect(pickQuality(393, 852, true).shadowMap).toBeLessThan(2048);
    expect(pickQuality(852, 393, false).particles).toBeLessThan(1);
  });
});
