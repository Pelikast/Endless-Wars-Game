import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import type { TerrainId, UnitTypeId } from '@awm/engine';
import type { BattleSideSpec, BattleSpec } from '../src/render/battle/spec.js';
import { battleCamera, fitDistance, screenBox, STRIP_GAP, type CameraPlace } from '../src/render/diorama/battle/camera.js';
import { battleStage } from '../src/render/diorama/battle/choice.js';
import { BACKBOARD_HEIGHT, battleLayout, DEPTH_PER_UNIT, footAt, FORMATION_Z, GAP, HOVER, plinthPlan, plinthTiles, plinthX, PLINTH_ROWS, PX_PER_TILE, underFloor } from '../src/render/diorama/battle/layout.js';
import { FOV } from '../src/render/diorama/rig.js';
import { BASE_Y } from '../src/render/diorama/terrain.js';

const row = (tiles: TerrainId[], width: number, r: number) => tiles.slice(r * width, (r + 1) * width);
const LAND = { air: false, lift: 0, sink: 0 };
const side = (type: UnitTypeId, terrain: TerrainId): BattleSideSpec => ({ type, army: 0, hpBefore: 100, hpAfter: 50, terrain, secondary: false, tileArmy: -1 });
const spec = (a: TerrainId, b: TerrainId): BattleSpec => ({ sides: [side('infantry', a), side('tank', b)], attacker: 0, countered: true });

describe('HD-2D battle plinths', () => {
  it('stands the terrain\'s scenery on the back row, a plain before it', () => {
    for (const t of ['wood', 'mountain'] as const) {
      const tiles = plinthTiles('infantry', t, 4);
      expect(tiles).toHaveLength(4 * PLINTH_ROWS);
      expect(row(tiles, 4, 0)).toEqual([t, t, t, t]);
      for (let r = 1; r < PLINTH_ROWS; r++) expect(row(tiles, 4, r).every((x) => x === 'plain')).toBe(true);
      expect(plinthPlan('infantry', t, 120).paved).toBe(false);
    }
  });

  it('paves a building\'s plinth with the battle screen\'s floor, its houses only on the backdrop (no city models on the plinth)', () => {
    for (const t of ['city', 'hq', 'base', 'airport', 'port', 'lab', 'comTower', 'silo'] as const) {
      const plan = plinthPlan('infantry', t, 120);
      expect(plan.tiles.every((x) => x === 'plain'), t).toBe(true);
      expect(plan.paved, t).toBe(true);
    }
    // Ships in a port float on the sea, the port behind them.
    expect(plinthPlan('lander', 'port', 120).paved).toBe(false);
    expect(plinthPlan('tank', 'road', 120).paved).toBe(false);
  });

  it('runs a road or river across under the formation', () => {
    const road = plinthTiles('tank', 'road', 4);
    const under = Math.floor(FORMATION_Z);
    expect(row(road, 4, under)).toEqual(['road', 'road', 'road', 'road']);
    expect(road.filter((t) => t === 'road')).toHaveLength(4);
    expect(row(plinthTiles('infantry', 'river', 3), 3, under)).toEqual(['river', 'river', 'river']);
  });

  it('runs a large figure\'s pipe under its own foot: the Piperunner stands back, on it', () => {
    const plan = plinthPlan('piperunner', 'pipe', 120, -64);
    const row1 = Math.floor(FORMATION_Z - 64 * DEPTH_PER_UNIT);
    expect(row1).toBeLessThan(Math.floor(FORMATION_Z));
    expect(row(plan.tiles, plan.width, row1).every((t) => t === 'pipe')).toBe(true);
    expect(plan.tiles.filter((t) => t === 'pipe')).toHaveLength(plan.width);
  });

  it('floats ships on the sea (a port behind them), and a beach runs down to it', () => {
    expect(plinthTiles('cruiser', 'sea', 3).every((t) => t === 'sea')).toBe(true);
    const port = plinthTiles('lander', 'port', 3);
    expect(row(port, 3, 0)).toEqual(['port', 'port', 'port']);
    expect(port.slice(3).every((t) => t === 'sea')).toBe(true);
    const beach = plinthTiles('infantry', 'shoal', 3);
    expect(row(beach, 3, PLINTH_ROWS - 1)).toEqual(['sea', 'sea', 'sea']);
    expect(row(beach, 3, 2)).toEqual(['shoal', 'shoal', 'shoal']);
  });

  it('makes a plinth wide enough for its formation, within bounds', () => {
    expect(plinthPlan('infantry', 'plain', 120).width).toBe(4);
    expect(plinthPlan('infantry', 'plain', 10).width).toBe(3);
    expect(plinthPlan('battleship', 'sea', 600).width).toBe(7);
  });

  it('sets the plinths side by side across the gap', () => {
    const l = battleLayout(plinthPlan('infantry', 'plain', 120), plinthPlan('battleship', 'sea', 200));
    expect(l.widths).toEqual([4, 7]);
    expect(l.width).toBe(4 + GAP + 7);
    expect(l.middle).toBe(4 + GAP / 2);
    expect(plinthX(l, 0)).toBe(0);
    expect(plinthX(l, 1)).toBe(4 + GAP);
    expect(l.depth).toBe(PLINTH_ROWS);
  });
});

describe('HD-2D battle: the battle screen in 3D', () => {
  const l = battleLayout(plinthPlan('infantry', 'plain', 120), plinthPlan('tank', 'plain', 120));
  const out: [number, number, number] = [0, 0, 0];

  it('mirrors the halves: each side\'s feet on its own plinth, farther out the farther from the middle', () => {
    const [lx] = footAt(l, 0, LAND, 64, 0, 0, out);
    expect(lx).toBeCloseTo(l.middle - GAP / 2 - 64 / PX_PER_TILE);
    const [rx] = footAt(l, 1, LAND, 64, 0, 0, out);
    expect(rx).toBeCloseTo(l.middle + GAP / 2 + 64 / PX_PER_TILE);
    expect(lx).toBeGreaterThanOrEqual(0);
    expect(rx).toBeLessThanOrEqual(l.width);
  });

  it('turns the screen\'s depth into rows of the plinth, its height into height', () => {
    expect(footAt(l, 0, LAND, 64, 0, -80, out)[2]).toBeCloseTo(FORMATION_Z - 80 * DEPTH_PER_UNIT);
    expect(footAt(l, 0, LAND, 64, 0, 80, out)[2]).toBeCloseTo(FORMATION_Z + 80 * DEPTH_PER_UNIT);
    // The whole formation stands on its plinth's floor, before the back row.
    expect(FORMATION_Z - 80 * DEPTH_PER_UNIT).toBeGreaterThan(1);
    expect(FORMATION_Z + 80 * DEPTH_PER_UNIT).toBeLessThan(PLINTH_ROWS);
    expect(footAt(l, 0, LAND, 64, -32, 0, out)[1]).toBeCloseTo(1);
  });

  it('stands a large land figure on the bottom of its drawing, not sunk into the plinth (an APC\'s box hangs 64 pixels below its foot)', () => {
    expect(footAt(l, 1, { air: false, lift: 0, sink: 64 }, 64, 0, 0, out)[1]).toBeCloseTo(64 / PX_PER_TILE);
    // Its drawing's bottom row, 64 pixels down the picture, meets the floor.
    expect(footAt(l, 1, { air: false, lift: 0, sink: 64 }, 64, 64, 0, out)[1]).toBeCloseTo(0);
  });

  it('flies aircraft above their plinth, a large one raised by its lift', () => {
    expect(footAt(l, 1, { air: true, lift: 0, sink: 0 }, 64, 0, 0, out)[1]).toBeCloseTo(HOVER / PX_PER_TILE);
    expect(footAt(l, 1, { air: true, lift: -16, sink: 0 }, 64, 0, 0, out)[1]).toBeCloseTo((HOVER + 16) / PX_PER_TILE);
  });

  it('takes a flying side\'s bombs out of the picture where they reach its floor, as they leave the battle screen\'s panel', () => {
    const bomber = { air: true, lift: -16, sink: 0 };
    // Dropped 32 pixels under the bomber: seen falling down to the floor, never into it.
    for (const y of [32, 60, HOVER + 16]) {
      expect(underFloor(bomber, y)).toBe(false);
      expect(footAt(l, 0, bomber, 64, y, 0, out)[1]).toBeGreaterThanOrEqual(0);
    }
    expect(underFloor(bomber, HOVER + 17)).toBe(true);
    expect(footAt(l, 0, bomber, 64, HOVER + 17, 0, out)[1]).toBeLessThan(0);
    // A shell that falls short on the ground stays in the picture: the land takes it.
    expect(underFloor({ air: false, lift: 0 }, 200)).toBe(false);
  });
});

describe('HD-2D battle camera', () => {
  const l = battleLayout(plinthPlan('infantry', 'plain', 120), plinthPlan('tank', 'plain', 120));
  const place = (): CameraPlace => ({ position: [0, 0, 0], target: [0, 0, 0] });

  it('takes the classic battle screen\'s box on a wide screen: 4:3, as wide as fits, at most 1024 pixels, centred', () => {
    expect(screenBox(1280, 800)).toEqual({ viewW: 1280, viewH: 800, boxW: 1024, boxH: 768, boxTop: 16, upright: false, hudScale: 4, stripLeft: 0, stripTop: 0, stripBottom: 0 });
    const phone = screenBox(852, 393);
    expect(phone.upright).toBe(false);
    expect(phone.boxH).toBeCloseTo(393);
  });

  it('upright, keeps the panel strips inside the safe area and gives the blocks the room between them', () => {
    const safe = { top: 47, right: 0, bottom: 34, left: 0 };
    const s = screenBox(393, 852, safe);
    expect(s.upright).toBe(true);
    expect(s.boxW).toBe(393);
    // The strips span the safe area's width less their margins; at their highest under the notch, at their lowest above the home bar.
    expect(s.stripLeft + 256 * s.hudScale).toBeLessThanOrEqual(393 - safe.right);
    expect(s.stripTop).toBeGreaterThanOrEqual(safe.top);
    expect(s.stripBottom + 72 * s.hudScale).toBeLessThanOrEqual(852 - safe.bottom);
    // The room lies between them (the top strip shows 60 rows), with a gap either side.
    expect(s.boxTop).toBeCloseTo(s.stripTop + 60 * s.hudScale + STRIP_GAP);
    expect(s.boxTop + s.boxH).toBeCloseTo(s.stripBottom - STRIP_GAP);
  });

  it('shows the whole blocks inside the box: the boards\' tops and the plinths\' front feet, wide or upright', () => {
    for (const [w, h] of [[1280, 800], [393, 852], [852, 393]] as const) {
      const s = screenBox(w, h);
      for (const ms of [0, 3000, 8000]) {
        const p = battleCamera(l, s, FOV, ms, 0, [0, 0], { position: [0, 0, 0], target: [0, 0, 0] });
        const cam = new PerspectiveCamera(FOV, w / h, 1, 400);
        cam.position.set(...p.position);
        cam.lookAt(...p.target);
        cam.updateMatrixWorld();
        for (const [x, y, z] of [[0, BACKBOARD_HEIGHT, 0], [l.width, BACKBOARD_HEIGHT, 0], [0, BASE_Y, l.depth], [l.width, BASE_Y, l.depth]] as const) {
          const v = new Vector3(x, y, z).project(cam);
          const sx = ((v.x + 1) / 2) * w;
          const sy = ((1 - v.y) / 2) * h;
          expect(sx, `${w}x${h} ${ms} ${x},${y},${z}`).toBeGreaterThanOrEqual((w - s.boxW) / 2 - 1);
          expect(sx).toBeLessThanOrEqual((w + s.boxW) / 2 + 1);
          expect(sy, `${w}x${h} ${ms} ${x},${y},${z}`).toBeGreaterThanOrEqual(s.boxTop - 1);
          expect(sy, `${w}x${h} ${ms} ${x},${y},${z}`).toBeLessThanOrEqual(s.boxTop + s.boxH + 1);
        }
      }
    }
  });

  it('fits both plinths side by side in the box across, wide or upright', () => {
    for (const [w, h] of [[1280, 800], [393, 852], [852, 393]] as const) {
      const s = screenBox(w, h);
      const d = fitDistance(l, s, FOV);
      const across = 2 * d * Math.tan((FOV * Math.PI) / 360) * (s.boxW / s.viewH);
      expect(across).toBeGreaterThanOrEqual(l.width);
    }
  });

  it('upright, frames the pair by the screen\'s width, tighter than on a wide screen', () => {
    const s = screenBox(393, 852);
    const d = fitDistance(l, s, FOV);
    const across = 2 * d * Math.tan((FOV * Math.PI) / 360) * (s.boxW / s.viewH);
    expect(across).toBeLessThan(l.width + 2);
    // The pair stays on one row: the armies face each other across the gap.
    const out: CameraPlace = { position: [0, 0, 0], target: [0, 0, 0] };
    battleCamera(l, s, FOV, 3000, 0, [0, 0], out);
    expect(Math.abs(out.position[0] - l.width / 2)).toBeLessThan(d * 0.05);
  });

  it('dollies in, then turns slowly, looking from the front and above', () => {
    const s = screenBox(1280, 800);
    const start = battleCamera(l, s, FOV, 0, 0, [0, 0], place());
    const later = battleCamera(l, s, FOV, 2000, 0, [0, 0], place());
    const end = battleCamera(l, s, FOV, 8000, 0, [0, 0], place());
    const dist = (p: CameraPlace) => Math.hypot(...p.position.map((v, i) => v - p.target[i]!));
    expect(dist(start)).toBeGreaterThan(dist(later));
    expect(dist(later)).toBeCloseTo(fitDistance(l, s, FOV));
    for (const p of [start, later, end]) {
      expect(p.position[2]).toBeGreaterThan(p.target[2]);
      expect(p.position[1]).toBeGreaterThan(p.target[1]);
    }
    // Turned from the left of the set to its right.
    expect(start.position[0]).toBeLessThan(start.target[0]);
    expect(end.position[0]).toBeGreaterThan(end.target[0]);
  });

  it('shakes with the hits, still when nothing shakes', () => {
    const s = screenBox(1280, 800);
    const still = battleCamera(l, s, FOV, 3000, 0, [1, 1], place());
    const calm = battleCamera(l, s, FOV, 3000, 0, [0, 0], place());
    expect(still).toEqual(calm);
    const shaken = battleCamera(l, s, FOV, 3000, 14, [1, -1], place());
    expect(shaken.target[0]).not.toBeCloseTo(calm.target[0], 3);
    expect(Math.abs(shaken.target[0] - calm.target[0])).toBeLessThan(0.1);
  });
});

describe('HD-2D battle or the battle screen of Dual Strike', () => {
  it('shows the HD-2D battle on the HD-2D board only', () => {
    expect(battleStage(true, false, spec('plain', 'road'))).toBe('hd2d');
    expect(battleStage(false, false, spec('plain', 'road'))).toBe('classic');
  });

  it('falls back to the battle screen when the theatre failed or for a tile it does not build', () => {
    expect(battleStage(true, true, spec('plain', 'road'))).toBe('classic');
    expect(battleStage(true, false, spec('structure', 'road'))).toBe('classic');
  });
});
