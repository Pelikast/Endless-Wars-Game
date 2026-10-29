import { describe, expect, it } from 'vitest';
import type { GameEvent, Unit } from '@awm/engine';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Session } from '../src/game/session.js';
import { mapBlasts } from '../src/game/blasts.js';
import { blastRows, DRAWN_SIZE, DRAWN_STEPS } from '../src/render/explosion/drawn.js';
import { cellBounds } from '../src/render/explosion/pictures.js';

function game() {
  const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos: [null, null], seed: 1 });
  const s = session.state;
  const before = new Map<number, Unit>(s.units.map((u) => [u.id, { ...u }]));
  const tiles = s.tiles.map((t) => ({ ...t }));
  const all = { team: s.players[0]!.team, vis: s.tiles.map(() => true) };
  return { s, before, tiles, all };
}

describe('explosions on the map', () => {
  it('blows up a destroyed unit where it stood, or where it moved to', () => {
    const { s, before, tiles, all } = game();
    const u = s.units.find((x) => x.owner === 1)!;
    s.units = s.units.filter((x) => x !== u);
    const destroyed: GameEvent = { type: 'destroyed', unit: u.id };
    expect(mapBlasts([destroyed], s, before, tiles, new Set(), all)).toEqual([
      { x: u.x, y: u.y, cause: { kind: 'unit', type: u.type, army: s.players[1]!.army }, unit: before.get(u.id) },
    ]);
    // A Black Bomb flies to its target first: no picture of it is kept there.
    const moved: GameEvent = { type: 'moved', unit: u.id, path: [[u.x + 1, u.y]], trapped: false };
    expect(mapBlasts([moved, destroyed], s, before, tiles, new Set(), all)).toMatchObject([{ x: u.x + 1, y: u.y, unit: null }]);
  });

  it('leaves to the battle screen the units it shows, and hides what the viewer cannot see', () => {
    const { s, before, tiles, all } = game();
    const u = s.units.find((x) => x.owner === 1)!;
    const destroyed: GameEvent[] = [{ type: 'destroyed', unit: u.id }];
    expect(mapBlasts(destroyed, s, before, tiles, new Set([u.id]), all)).toEqual([]);
    const blind = { ...all, vis: all.vis.map(() => false) };
    expect(mapBlasts(destroyed, s, before, tiles, new Set(), blind)).toEqual([]);
    // The viewer's own unit always shows.
    const mine = s.units.find((x) => x.owner === 0)!;
    expect(mapBlasts([{ type: 'destroyed', unit: mine.id }], s, before, tiles, new Set(), blind)).toHaveLength(1);
  });

  it('shows a structure destroyed at its bottom middle tile, and a pipe seam hit', () => {
    const { s, before, tiles, all } = game();
    s.structures = [{ id: 7, type: 'blackCannon', x: 2, y: 1, width: 3, height: 3, facing: 'down', owner: 1, hp: 0, maxHp: 99, destroyed: true, countdown: 0, interval: 0, targets: [] }];
    const hit: GameEvent[] = [
      { type: 'structureHit', structure: 7, attacker: 0, hp: 0 },
      { type: 'structureDestroyed', structure: 7 },
    ];
    expect(mapBlasts(hit, s, before, tiles, new Set(), all)).toEqual([{ x: 3, y: 3, cause: { kind: 'structure', type: 'blackCannon', destroyed: true }, unit: null }]);
    tiles[5] = { ...tiles[5]!, terrain: 'pipeSeam', hp: 99 };
    s.tiles[5] = { ...tiles[5]!, hp: 40 };
    expect(mapBlasts([], s, before, tiles, new Set(), all)).toEqual([{ x: 5 % s.width, y: Math.floor(5 / s.width), cause: { kind: 'seam' }, unit: null }]);
  });

  it('draws our own explosion inside its 32x32 frame, as long as the game blast', () => {
    expect(DRAWN_STEPS.reduce((n, [f]) => n + f, 0)).toBe(35);
    for (const [, frame] of DRAWN_STEPS) {
      const rows = blastRows(frame);
      expect(rows).toHaveLength(DRAWN_SIZE);
      expect(rows.every((r) => r.length === DRAWN_SIZE && /^[.komcsdg]+$/.test(r))).toBe(true);
      expect(rows.join('').replace(/\./g, '').length, `frame ${frame}`).toBeGreaterThan(0);
    }
    // It swells, then thins out.
    const ink = (f: number) => blastRows(f).join('').replace(/\./g, '').length;
    expect(ink(0)).toBeLessThan(ink(4));
    expect(ink(8)).toBeLessThan(ink(5));
  });

  it('lines every frame of a sprite up in one box', () => {
    const o = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, tile: 0, hflip: false, vflip: false });
    expect(cellBounds([[o(-16, -32, 32, 32)], [o(-24, -40, 8, 8), o(8, -8, 16, 8)], []])).toEqual({ x: -24, y: -40, w: 48, h: 40 });
  });
});
