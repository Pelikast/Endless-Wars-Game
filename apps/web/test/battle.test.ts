import { describe, expect, it } from 'vitest';
import type { BattleCell, BattleKit, BattleLayer, BattleUnit } from '@awm/rom';
import type { UnitTypeId } from '@awm/engine';
import { centre } from '../src/render/battle/formation.js';
import type { Side } from '../src/render/battle/parts.js';
import { isBlank } from '../src/render/battle/pieces.js';
import { H, lineRows, linePlace, W } from '../src/render/battle/screen.js';
import type { BattleSideSpec } from '../src/render/battle/spec.js';
import { figuresFor, fireKind, matchup, shotsFired, shotTargets } from '../src/render/battle/volley.js';

const cell = (x: number, y: number, w: number, h: number): BattleCell => ({ x, y, w, h, flipX: false, flipY: false, z: 0, tex: 0, pal: 0 });
const layer: BattleLayer = { sprites: [0], idle: 0, move: 0, stop: 0, fire: [0, 0, 0], destroyed: 0 };
const unit = (single: boolean, gun: number[] = [1, 2]): BattleUnit => ({
  single,
  palettes: [0, 0, 0, 0, 0],
  cells: single ? [[64, 0, 0]] : [[80, 0, -80], [32, 0, -40], [96, 0, 0], [32, 0, 40], [96, 0, 80]],
  scale: 1,
  weapons: [[layer]],
  gun,
  sounds: { fire: [] },
  fx: { hit: [null, null], shell: [null, null], blast: null, dust: null },
  shots: [null, null],
});
/** A kit whose sprite 0 shows `cells` (frame 0) and a pause (frame 1, an empty cell list). */
const kit = (cells: BattleCell[]): BattleKit => ({
  version: 0,
  textures: [new Uint8Array(32 * 64)],
  sprites: [{ texture: 0, frames: [cells, []], scripts: [[0x0010, 0xfd00]] }],
  palettes: [],
  units: {},
  fxPalette: new Uint16Array(16),
  grounds: {},
});
const side = (type: UnitTypeId, u: BattleUnit): Side => {
  const spec: BattleSideSpec = { type, army: 0, hpBefore: 100, hpAfter: 100, terrain: 'plain', secondary: false, tileArmy: -1 };
  return {
    spec,
    unit: u,
    layers: [layer],
    figures: [],
    shown: 1,
    flash: 0,
    shake: 0,
    impact: -1,
    offset: 0,
    lift: 0,
    sink: 0,
    spread: 0.85,
    reach: 0,
    view: { spec, air: false, lift: 0, sink: 0, shake: 0, impact: -1, reach: 0, rail: null, faces: null, line: null, pieces: [] },
  };
};

describe('battle volleys', () => {
  it('fires one shot per standing figure: a Mech at 1 HP, one soldier, sends one rocket, on one Tank', () => {
    const mech = unit(false);
    expect(figuresFor(mech, 10)).toBe(1);
    expect(shotsFired(mech, figuresFor(mech, 10), 10)).toBe(1);
    expect(shotTargets(1, 5)).toEqual([0]);
    expect(shotTargets(shotsFired(mech, 5, 100), 5)).toEqual([0, 1, 2, 3, 4]);
  });

  it('lands every shot, going round the target\'s figures when they are fewer; none on no one', () => {
    expect(shotTargets(5, 2)).toEqual([0, 1, 0, 1, 0]);
    expect(shotTargets(3, 1)).toEqual([0, 0, 0]);
    expect(shotTargets(3, 0)).toEqual([]);
  });

  it('fires a large figure once per 2 HP shown, at most five', () => {
    const ship = unit(true);
    expect(shotsFired(ship, 1, 100)).toBe(5);
    expect(shotsFired(ship, 1, 30)).toBe(2);
    expect(shotsFired(ship, 1, 5)).toBe(1);
    expect(shotsFired(ship, 0, 50)).toBe(0);
  });

  it('aims by the target\'s altitude: an Anti-Air at a Bomber fires up, at Infantry level', () => {
    expect(matchup('antiAir', 'infantry')).toBe(0);
    expect(matchup('antiAir', 'bomber')).toBe(1);
    expect(matchup('bCopter', 'antiAir')).toBe(2);
    expect(matchup('fighter', 'bomber')).toBe(0);
  });

  it('makes a rapid-fire weapon\'s flashes and sparks gunfire: a Tank\'s machine gun lights nothing, its cannon does', () => {
    const tank = unit(false, [1, 2]);
    expect(fireKind(tank, 0, 'muzzle')).toBe('muzzle');
    expect(fireKind(tank, 1, 'muzzle')).toBe('gunfire');
    expect(fireKind(tank, 1, 'spark')).toBe('gunfire');
    expect(fireKind(tank, 0, 'spark')).toBe('spark');
  });
});

describe('battle pictures', () => {
  it('shows nothing for a pause (a muzzle flash waiting on an empty frame for its figure\'s shot)', () => {
    const k = kit([cell(-8, -16, 16, 16)]);
    expect(isBlank(k, 0, 0)).toBe(false);
    expect(isBlank(k, 0, 1)).toBe(true);
    expect(isBlank(k, 0, 9)).toBe(true);
    expect(isBlank(k, 3, 0)).toBe(true);
  });
});

describe('battle formations', () => {
  it('notes how far a large land figure\'s drawing hangs below its foot: an APC\'s box, centred on it', () => {
    const apc = side('apc', unit(true));
    centre(kit([cell(-32, 0, 64, 64), cell(-8, -8, 16, 32)]), apc, false);
    expect(apc.sink).toBe(64);
    const tank = side('tank', unit(false));
    centre(kit([cell(-24, -48, 48, 48)]), tank, false);
    expect(tank.sink).toBe(0);
  });

  it('leaves a ship\'s hull and wake below its foot, on the sea', () => {
    const ship = side('lander', unit(true));
    centre(kit([cell(-48, -32, 64, 64), cell(16, 32, 64, 32)]), ship, false);
    expect(ship.sink).toBe(0);
  });
});

describe('battle lines', () => {
  it('shows each CO\'s line next to its face, in its corner, past the panel', () => {
    // On the ground the faces are at the top corners: the line just under the panel.
    expect(linePlace(0, false)).toEqual([24, 56]);
    expect(linePlace(1, false)).toEqual([W - 24 - 64, 56]);
    // In the air they are at the bottom corners: the line just over the panel.
    expect(linePlace(0, true)).toEqual([24, 104]);
    expect(lineRows(true)[1]).toBeLessThanOrEqual(H - 56);
    expect(lineRows(false)).toEqual([56, 88]);
    // Each side's line stays in its half.
    expect(linePlace(1, false)[0]).toBeGreaterThanOrEqual(W / 2);
    expect(linePlace(0, false)[0] + 64).toBeLessThanOrEqual(W / 2);
  });
});
