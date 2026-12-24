import { describe, expect, it } from 'vitest';
import type { Action, GameEvent, Unit } from '@awm/engine';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Session } from '../src/game/session.js';
import { mapShots } from '../src/game/shots.js';
import { MUZZLE_OFFSET } from '@awm/rom';
import { muzzlePoint } from '../src/render/shots/pictures.js';
import { Cues } from '../src/render/cues.js';
import { loopedSteps, stepAt, TileEffects } from '../src/render/tile-effects.js';
import { UnitWalks } from '../src/render/unit-walks.js';
import { birdWrap, fieldCopies, pixels, seedBirds, seedParticles, stepBirds, stepParticles } from '../src/render/weather/field.js';

function game() {
  const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos: [null, null], seed: 1 });
  const s = session.state;
  const before = new Map<number, Unit>(s.units.map((u) => [u.id, { ...u }]));
  const all = { team: s.players[0]!.team, vis: s.tiles.map(() => true) };
  return { s, before, all };
}

describe('shots on the map', () => {
  it('shows a silo launch from where the unit stopped, then the fall on the target with the HP left', () => {
    const { s, before, all } = game();
    const u = s.units.find((x) => x.owner === 0)!;
    const target = s.units.find((x) => x.owner === 1)!;
    target.hp = Math.max(1, target.hp - 30);
    const action: Action = { type: 'move', unit: u.id, path: [[u.x + 1, u.y]], then: { type: 'launch', x: target.x, y: target.y } };
    expect(mapShots(action, [], s, before, all)).toEqual([{ kind: 'silo', from: [u.x + 1, u.y], to: [target.x, target.y], hits: [{ tile: [target.x, target.y], hp: target.hp }] }]);
    // Out of sight, only the fall on the viewer's own hit units shows; nothing when neither end is seen.
    const blind = { ...all, vis: all.vis.map(() => false) };
    const enemy = { team: 1, vis: all.vis.map(() => false) };
    expect(mapShots(action, [], s, before, enemy)).toMatchObject([{ kind: 'silo', from: null, to: [target.x, target.y] }]);
    expect(mapShots(action, [], s, before, blind)).toMatchObject([{ kind: 'silo', from: [u.x + 1, u.y], to: [target.x, target.y], hits: [] }]);
  });

  it("shows a scripted strike (Victory or Death!'s Black Arc) as a missile falling on its tile, when seen or hitting a unit seen", () => {
    const { s, before, all } = game();
    const target = s.units.find((x) => x.owner === 0)!;
    target.hp = 1;
    const strike: GameEvent = { type: 'strike', x: target.x, y: target.y, hits: [{ unit: target.id, hp: 1 }] };
    expect(mapShots(undefined, [strike], s, before, all)).toEqual([{ kind: 'silo', from: null, to: [target.x, target.y], hits: [{ tile: [target.x, target.y], hp: 1 }] }]);
    const blind = { team: 1, vis: all.vis.map(() => false) };
    expect(mapShots(undefined, [strike], s, before, blind)).toEqual([]);
  });

  it('shows a Black Bomb blast where it stood, and a cannon shot from its corner to the unit it hit', () => {
    const { s, before, all } = game();
    const u = s.units.find((x) => x.owner === 0)!;
    const bomb: Action = { type: 'move', unit: u.id, path: [], then: { type: 'explode' } };
    expect(mapShots(bomb, [], s, before, all)).toEqual([{ kind: 'bomb', at: [u.x, u.y], hits: [] }]);
    const target = s.units.find((x) => x.owner === 1)!;
    s.structures.push({ id: 7, type: 'blackCannon', x: 2, y: 3, width: 3, height: 3, facing: 'up', owner: null, hp: 99, maxHp: 99, destroyed: false, countdown: 0, interval: 1, targets: [] });
    const fired: GameEvent = { type: 'structureFired', structure: 7, tiles: [[target.x, target.y]], hits: [{ unit: target.id, hp: 4 }] };
    expect(mapShots(undefined, [fired], s, before, all)).toEqual([{ kind: 'cannon', type: 'blackCannon', at: [2, 3], facing: 'up', target: [target.x, target.y], hits: [{ tile: [target.x, target.y], hp: 4 }] }]);
    // A volcano's rocks fall on the tiles in sight; a laser's beam hits every tile at once.
    s.structures.push({ id: 8, type: 'volcano', x: 0, y: 0, width: 4, height: 4, facing: 'down', owner: null, hp: 0, maxHp: 0, destroyed: false, countdown: 0, interval: 1, targets: [] });
    const erupted: GameEvent = { type: 'structureFired', structure: 8, tiles: [[5, 5], [6, 6]], hits: [] };
    expect(mapShots(undefined, [erupted], s, before, all)).toEqual([{ kind: 'volcano', at: [0, 0], tiles: [[5, 5], [6, 6]], hits: [] }]);
    s.structures.push({ id: 9, type: 'laser', x: 1, y: 1, width: 1, height: 1, facing: 'down', owner: null, hp: 99, maxHp: 99, destroyed: false, countdown: 0, interval: 1, targets: [] });
    expect(mapShots(undefined, [{ type: 'structureFired', structure: 9, tiles: [[1, 2]], hits: [] }], s, before, all)).toMatchObject([{ kind: 'beam', at: [1, 1], tiles: [[1, 2]] }]);
  });

  it('loops an animation for a while and runs cues in order of their time', () => {
    expect(loopedSteps([[2, 0], [2, 1]], 7)).toEqual([[2, 0], [2, 1], [2, 0], [1, 1]]);
    expect(loopedSteps([], 5)).toEqual([]);
    expect(stepAt(loopedSteps([[2, 0], [2, 1]], 7), 6)).toBe(1);
    const cues = new Cues();
    const ran: string[] = [];
    cues.at(10, () => ran.push('later'));
    cues.at(2, () => {
      ran.push('soon');
      cues.at(1, () => ran.push('chained'));
    });
    expect(cues.busy).toBe(true);
    cues.step(50);
    expect(ran).toEqual(['soon']);
    cues.step(50);
    expect(ran).toEqual(['soon', 'chained']);
    cues.step(200);
    expect(ran).toEqual(['soon', 'chained', 'later']);
    expect(cues.busy).toBe(false);
  });

  it('stops every cue, effect and walk at once when the action that started them is taken back', () => {
    const cues = new Cues();
    const ran: string[] = [];
    cues.at(2, () => ran.push('cue'));
    const effects = new TileEffects();
    effects.play({ textures: [], steps: [[10, 0]], origin: [8, 16] }, [1, 1], 0, null, () => ran.push('ended'));
    const walks = new UnitWalks(() => null);
    walks.start(1, [[0, 0], [3, 0]]);
    for (const board of [cues, effects, walks]) {
      expect(board.busy).toBe(true);
      board.clear();
      expect(board.busy).toBe(false);
    }
    cues.step(100);
    effects.step(100, 16);
    expect(ran).toEqual([]);
  });
});

describe('weather over the map', () => {
  const speeds = [[192, 224, 0], [240, 320, 1]] as const;
  let n = 0;
  const random = () => ((n += 0.37) % 1);

  it('seeds 32 particles in the field with the table speeds scaled by the weather, and wraps them', () => {
    n = 0;
    const rain = seedParticles('rain', speeds, random);
    expect(rain).toHaveLength(32);
    expect(rain[0]).toMatchObject({ vx: 192 * 3, vy: 224 * 8, frame: 0 });
    expect(rain[1]).toMatchObject({ vx: 240 * 3, vy: 320 * 8, frame: 1 });
    const sand = seedParticles('sandstorm', speeds, random);
    expect(sand[0]).toMatchObject({ vx: 192 * 20, vy: 224 });
    const p = rain[0]!;
    p.x = 255 * 256;
    p.y = 255 * 256;
    stepParticles(rain);
    // 255 pixels plus 2.25 wrap past the field's 256.
    expect(pixels(p.x)).toBe(1);
    expect(p.y).toBe((255 * 256 + 224 * 8) % (256 * 256));
  });

  it('wraps the birds at 512 pixels, or 1024 on a wide map, and counts their flight', () => {
    expect(birdWrap(20)).toBe(512);
    expect(birdWrap(32)).toBe(1024);
    n = 0;
    const birds = seedBirds([[48, -80]], 20, 10, random);
    expect(birds).toHaveLength(4);
    const b = birds[0]!;
    b.x = 511 * 256;
    b.y = 0;
    const frame = b.frame;
    stepBirds(birds, 20, 10);
    expect(pixels(b.x)).toBe(511);
    expect(b.y).toBe(512 * 256 - 80);
    expect(b.frame).toBe(frame + 1);
  });

  it('repeats the field over the map pixels the camera shows', () => {
    expect(fieldCopies(0, 256)).toEqual([0]);
    expect(fieldCopies(100, 700)).toEqual([0, 1, 2]);
    expect(fieldCopies(300, 301)).toEqual([1]);
  });
});

describe('muzzle flashes', () => {
  it("starts at the ROM's point, but at the barrel on the Black Cannon's two sides", () => {
    for (const facing of ['down', 'up'] as const) expect(muzzlePoint('blackCannon', facing)).toEqual(MUZZLE_OFFSET.blackCannon);
    for (const facing of ['down', 'up', 'left', 'right'] as const) expect(muzzlePoint('minicannon', facing)).toEqual(MUZZLE_OFFSET.minicannon);
    const [left, right] = [muzzlePoint('blackCannon', 'left'), muzzlePoint('blackCannon', 'right')];
    // Past the sides of its three tiles, symmetric about them, at the height of the barrel.
    expect(left[0]).toBeLessThan(0);
    expect(left[0] + right[0]).toBe(48);
    expect(left[1]).toBe(right[1]);
    expect(left[1]).toBeLessThan(MUZZLE_OFFSET.blackCannon[1]);
  });
});
