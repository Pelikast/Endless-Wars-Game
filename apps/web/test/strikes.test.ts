import { describe, expect, it } from 'vitest';
import { activateEffects, type GameState, type Unit, type UnitTypeId } from '@awm/engine';
import type { Tile } from '@awm/ai';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Session } from '../src/game/session.js';
import { powerStrikes, strikes, strikeSites } from '../src/game/strikes.js';
import { boltFade, BOLT_FADE_IN, BOLT_FADE_OUT, BOLT_HOLD, meteorFlight, meteorStartX } from '../src/render/shots/strike-motion.js';

/** A demo game whose units are replaced by `units` ([owner, x, y, hp, type]), player 0 led by `co`. */
function game(co: string, units: [number, number, number, number, UnitTypeId?][]): { session: Session; s: GameState } {
  const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos: [null, null], seed: 1 });
  const s = session.state;
  const model = s.units[0]!;
  s.units = units.map(([owner, x, y, hp, type], i) => ({ ...model, id: 100 + i, owner, x, y, hp, type: type ?? 'infantry', carriedBy: null, cargo: [] }));
  s.players[0]!.co = session.rules.cos[co]!;
  return { session, s };
}

const unitsOf = (s: GameState) => new Map<number, Unit>(s.units.map((u) => [u.id, { ...u }]));

/** Runs the power of player 0's CO (block 2, or 1 for AW1) through the engine. */
function strikeWith(session: Session, s: GameState, block: 1 | 2): ReadonlyMap<number, Unit> {
  const before = unitsOf(s);
  activateEffects(s, session.rules, 0, s.players[0]!.co!.blocks[block], () => {
    throw new Error('no spawn');
  });
  return before;
}

/** The HP each unit would have after `damage` on each site's diamond (power damage stops at 1). */
function replay(before: ReadonlyMap<number, Unit>, sites: Tile[], damage: number): number[] {
  return [...before.values()].map((u) => {
    let hp = u.hp;
    for (const [x, y] of sites) if (Math.abs(u.x - x) + Math.abs(u.y - y) <= 2) hp = hp < damage + 1 ? 1 : hp - damage;
    return hp;
  });
}

describe('power strikes on the map', () => {
  it("finds the engine's site of Von Bolt's bolt: the first tile, row by row, of the best diamond", () => {
    const { session, s } = game('awds:vonBolt', [[0, 1, 1, 100], [1, 8, 6, 100, 'tank'], [1, 9, 6, 100, 'tank'], [1, 1, 7, 100]]);
    const before = strikeWith(session, s, 2);
    const sites = strikeSites(before, s.units, s.width, s.height, 1, 30);
    // The two tanks are worth more than the infantry: the first tile, row by row, reaching both is (8, 5).
    expect(sites).toEqual([[8, 5]]);
    expect(replay(before, sites, 30)).toEqual(s.units.map((u) => u.hp));
  });

  it("covers Rachel's three missiles, so that they hit every unit as many times as it was hit", () => {
    const { session, s } = game('awds:rachel', [[0, 0, 0, 100], [1, 4, 4, 100, 'tank'], [1, 5, 4, 100], [1, 10, 2, 100], [1, 1, 7, 50, 'artillery'], [1, 2, 7, 15]]);
    const before = strikeWith(session, s, 2);
    const sites = strikeSites(before, s.units, s.width, s.height, 3, 30);
    expect(sites.length).toBeGreaterThan(0);
    expect(sites.length).toBeLessThanOrEqual(3);
    expect(replay(before, sites, 30)).toEqual(s.units.map((u) => u.hp));
  });

  it("finds Sturm's meteor in AW1, centred on an enemy, as hitting the same units", () => {
    const { session, s } = game('aw1:sturm', [[0, 0, 0, 100], [1, 6, 6, 100, 'mdTank'], [1, 7, 7, 100], [1, 11, 1, 100]]);
    const before = strikeWith(session, s, 1);
    const sites = strikeSites(before, s.units, s.width, s.height, 1, 80);
    expect(sites).toHaveLength(1);
    expect(replay(before, sites, 80)).toEqual(s.units.map((u) => u.hp));
  });

  it('names each power that strikes and what falls, with the HP of the units seen', () => {
    const { session, s } = game('awds:vonBolt', [[0, 1, 1, 100], [1, 8, 6, 100]]);
    const before = strikeWith(session, s, 2);
    const all = { team: 0, vis: new Array<boolean>(s.width * s.height).fill(true) };
    const e = { type: 'power', player: 0, which: 'superPower' } as const;
    expect(strikes(e, s)).toBe(true);
    expect(powerStrikes(e, s, before, all)).toEqual([{ kind: 'bolt', at: [8, 4], hits: [{ tile: [8, 6], hp: 70 }] }]);
    // In the fog the bolt still shows, without the HP of what it hit.
    expect(powerStrikes(e, s, before, { team: 0, vis: [] })).toEqual([{ kind: 'bolt', at: [8, 4], hits: [] }]);
    s.players[0]!.co = session.rules.cos['awds:rachel']!;
    expect(powerStrikes(e, s, before, all)[0]).toMatchObject({ kind: 'silo', from: null, to: [8, 4] });
    s.players[0]!.co = session.rules.cos['aw2:sturm']!;
    expect(powerStrikes(e, s, before, all)[0]).toMatchObject({ kind: 'meteor' });
    s.players[0]!.co = session.rules.cos['awds:olaf']!;
    expect(strikes(e, s)).toBe(false);
  });
});

describe('strike motion', () => {
  it("blends the bolt in over 5 frames, holds it 20 and blends it out over 80 (gExMachinaBoltScript)", () => {
    const fade = boltFade();
    expect(fade).toHaveLength(BOLT_FADE_IN + BOLT_HOLD + BOLT_FADE_OUT);
    expect(fade[0]).toBeCloseTo(0.2);
    expect(fade.slice(BOLT_FADE_IN - 1, BOLT_FADE_IN + BOLT_HOLD).every((a) => a === 1)).toBe(true);
    expect(fade.at(-1)).toBe(0);
  });

  it('flies the meteor in 51 frames onto the tile centre, shrinking from twice its size', () => {
    const { offsets, zoom } = meteorFlight(-100);
    expect(offsets).toHaveLength(0x33);
    expect(offsets[0]![0]).toBe(Math.round(-100 * (1 - 1 / 0x33)));
    expect(offsets[0]![1]).toBe(Math.round(-128 * (1 - 1 / 0x33)) - 8);
    expect(offsets.at(-1)![0]).toBeCloseTo(0);
    expect(offsets.at(-1)![1]).toBe(-8);
    expect(zoom[0]).toBeCloseTo((0x200 - 5) / 0x100);
    expect(zoom.at(-1)).toBeCloseTo((0x200 - 5 * 0x33) / 0x100);
  });

  it('starts the meteor across the view from its tile, as far as the GBA screen allows', () => {
    // A tile 40 pixels left of the middle: from 40 pixels right of it, as x = 240 - x does.
    expect(meteorStartX(-40)).toBe(80);
    expect(meteorStartX(0)).toBeCloseTo(0);
    expect(meteorStartX(500)).toBe(-224);
  });
});
