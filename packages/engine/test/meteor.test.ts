import { describe, expect, it } from 'vitest';
import {
  applyAction,
  aw2BlastTarget,
  bestStrikeSite,
  createGame,
  GAME_RULES,
  resolveRuleset,
  rollMod,
  type MapDef,
  type TerrainId,
} from '../src/index.js';
import { makeMap } from './helpers.js';

const aw1 = resolveRuleset({ base: 'aw1' }, GAME_RULES);
const aw2 = resolveRuleset({ base: 'aw2' }, GAME_RULES);
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

/** A row of plains closed by both HQs, AW2's Sturm (army 0) against Andy unless `extra` says otherwise. */
function field(length: number, units: MapDef['units'], extra: Partial<MapDef> = {}): MapDef {
  return makeMap([...Array<TerrainId>(length).fill('plain'), ['hq', 0], ['hq', 1]], {
    rules: { base: 'aw2' },
    players: [{ army: 'os', co: 'aw2:sturm' }, { army: 'bm', co: 'aw2:andy' }],
    units,
    ...extra,
  });
}

/** The game on `map` once Sturm's meteor has been called with a full meter. */
function afterMeteor(map: MapDef, seed: number, dived: number[] = []) {
  const s = createGame(map, aw2, seed);
  for (const i of dived) s.units[i]!.dived = true;
  s.players[0]!.charge = 1e9;
  applyAction(s, aw2, { type: 'power', which: 'superPower' });
  return s;
}

const hps = (map: MapDef, seed: number, dived?: number[]) => afterMeteor(map, seed, dived).units.map((u) => u.hp);

describe('AW1 meteor (0x08063308)', () => {
  it('drops Sturm’s meteor on an enemy unit, sparing his own', () => {
    const map = makeMap(['plain', 'plain', 'plain', 'plain', 'plain', 'plain', ['hq', 0], ['hq', 1]], {
      rules: { base: 'aw1' },
      players: [{ army: 'os', co: 'aw1:sturm' }, { army: 'bm', co: 'aw1:andy' }],
      units: [
        { type: 'tank', owner: 1, x: 0, y: 0 },
        { type: 'infantry', owner: 1, x: 1, y: 0 },
        { type: 'tank', owner: 0, x: 3, y: 0 },
      ],
    });
    for (const seed of [1, 2, 3, 4]) {
      const s = createGame(map, aw1, seed);
      s.players[0]!.charge = 1e9;
      applyAction(s, aw1, { type: 'power', which: 'power' });
      expect(s.units.map((u) => u.hp)).toEqual([20, 20, 100]);
    }
  });
});

describe('AW2 meteor (0x0805C290, called at 0x080448EE)', () => {
  it('is centred on an enemy unit, never on the empty tile between two', () => {
    const map = field(5, [
      { type: 'tank', owner: 1, x: 0, y: 0 },
      { type: 'tank', owner: 1, x: 4, y: 0 },
    ]);
    // Dual Strike's picker, which AW2 used to share, takes the empty tile that reaches both.
    expect(bestStrikeSite(createGame(map, aw2, 1), aw2, 0, 80, 'funds')).toEqual([2, 0]);
    for (const seed of SEEDS) expect(hps(map, seed)).toEqual([20, 100]);
  });

  it('draws one of three aims: price x HP, HP, or price x HP with indirect units twice', () => {
    const map = field(12, [
      { type: 'neotank', owner: 1, x: 0, y: 0 },
      { type: 'infantry', owner: 1, x: 4, y: 0 },
      { type: 'infantry', owner: 1, x: 5, y: 0 },
      { type: 'infantry', owner: 1, x: 6, y: 0 },
      { type: 'rockets', owner: 1, x: 10, y: 0 },
    ]);
    const struck = [
      [20, 100, 100, 100, 100],
      [100, 20, 20, 20, 100],
      [100, 100, 100, 100, 20],
    ];
    const drawn = new Set<number>();
    for (const seed of SEEDS) {
      const aim = rollMod([...createGame(map, aw2, seed).rng], 3);
      drawn.add(aim);
      expect(hps(map, seed)).toEqual(struck[aim]);
    }
    expect(drawn.size).toBe(3);
  });

  it('adds nothing for a dived Sub, which may still be the centre', () => {
    const alone = field(10, [
      { type: 'sub', owner: 1, x: 0, y: 0 },
      { type: 'infantry', owner: 1, x: 8, y: 0 },
    ]);
    // The Sub comes first in slot order, so it wins the tie with the infantry two tiles away; the unit at
    // 10 HP, two tiles past the infantry, tells the two centres apart.
    const escorted = field(10, [
      { type: 'sub', owner: 1, x: 0, y: 0 },
      { type: 'infantry', owner: 1, x: 2, y: 0 },
      { type: 'infantry', owner: 1, x: 4, y: 0, hp: 10 },
    ]);
    for (const seed of SEEDS) {
      expect(hps(alone, seed, [0])).toEqual([100, 20]);
      expect(hps(escorted, seed, [0])).toEqual([20, 20, 10]);
    }
  });

  it('counts only what the acting army sees under fog', () => {
    const units: MapDef['units'] = [
      { type: 'recon', owner: 0, x: 0, y: 0 },
      { type: 'neotank', owner: 1, x: 10, y: 0 },
      { type: 'infantry', owner: 1, x: 4, y: 0 },
    ];
    for (const seed of SEEDS) {
      expect(hps(field(12, units, { fog: true }), seed)).toEqual([100, 100, 20]);
      expect(hps(field(12, units), seed)).toEqual([100, 20, 100]);
    }
  });

  it('subtracts the own team’s units once', () => {
    const map = field(10, [
      { type: 'tank', owner: 1, x: 0, y: 0 },
      { type: 'tank', owner: 0, x: 1, y: 0 },
      { type: 'tank', owner: 1, x: 2, y: 0 },
      { type: 'infantry', owner: 1, x: 8, y: 0, hp: 50 },
    ]);
    for (const seed of SEEDS) expect(hps(map, seed)).toEqual([20, 20, 20, 50]);
  });

  it('ignores units at 10 internal HP or less', () => {
    const map = field(10, [
      { type: 'neotank', owner: 1, x: 0, y: 0, hp: 10 },
      { type: 'infantry', owner: 1, x: 8, y: 0, hp: 11 },
    ]);
    for (const seed of SEEDS) expect(hps(map, seed)).toEqual([10, 1]);
  });

  it('falls nowhere when no sum is above 0', () => {
    const even = field(4, [
      { type: 'tank', owner: 1, x: 0, y: 0 },
      { type: 'tank', owner: 0, x: 1, y: 0 },
    ]);
    const losing = field(4, [
      { type: 'infantry', owner: 1, x: 0, y: 0 },
      { type: 'tank', owner: 0, x: 1, y: 0 },
    ]);
    for (const seed of SEEDS) {
      for (const map of [even, losing]) {
        const s = afterMeteor(map, seed);
        expect(s.units.map((u) => u.hp)).toEqual([100, 100]);
        expect(s.players[0]!.powerState).toBe('superPower');
      }
    }
  });

  it('prices every unit with the acting army’s CO, not the owner’s', () => {
    const map = field(12, [
      { type: 'tank', owner: 1, x: 0, y: 0 },
      { type: 'antiAir', owner: 2, x: 8, y: 0 },
    ], { players: [{ army: 'os', co: 'aw2:sturm' }, { army: 'bm', co: 'aw2:kanbei' }, { army: 'ge', co: 'aw2:andy' }] });
    const s = createGame(map, aw2, 1);
    const seen = new Uint8Array(s.width * s.height).fill(1);
    // Kanbei's own price (8400) would put his tank above the 8000 Anti-Air.
    expect(aw2BlastTarget(s, aw2, 0, 0, s.units, seen)).toBe(s.units[1]);
  });

  it('takes the acting CO’s price in whole hundreds', () => {
    const map = field(4, [{ type: 'infantry', owner: 2, x: 0, y: 0 }], {
      players: [{ army: 'os', co: 'aw2:andy' }, { army: 'bm', co: 'aw2:colin' }, { army: 'ge', co: 'aw2:andy' }],
    });
    // A price that only Colin's discount takes under 100, hence to nothing.
    const cheap = { ...aw2, units: { ...aw2.units, infantry: { ...aw2.units.infantry!, cost: 120 } } };
    const s = createGame(map, cheap, 1);
    const seen = new Uint8Array(s.width * s.height).fill(1);
    expect(aw2BlastTarget(s, cheap, 0, 0, s.units, seen)).toBe(s.units[0]);
    expect(aw2BlastTarget(s, cheap, 1, 0, s.units, seen)).toBeNull();
  });
});

describe('meteor centres among carried units', () => {
  // PickMeteorTargetByValue 0x0806334C and AW2's 0x0805C290 walk the enemies' slots, carried units included,
  // at their boarding tile.
  it.each([
    { base: 'aw1', rules: aw1, which: 'power' },
    { base: 'aw2', rules: aw2, which: 'superPower' },
  ] as const)('$base takes a carried unit’s boarding tile, unless phantom units are fixed', ({ base, rules, which }) => {
    const map = field(14, [
      { type: 'tank', owner: 1, x: 3, y: 0 },
      { type: 'tank', owner: 1, x: 7, y: 0 },
      { type: 'apc', owner: 1, x: 12, y: 0 },
      { type: 'infantry', owner: 1, x: 5, y: 0 },
    ], { rules: { base }, players: [{ army: 'os', co: `${base}:sturm` }, { army: 'bm', co: `${base}:andy` }] });
    for (const [fixBugs, hit] of [[undefined, 2], [['phantomCargo'] as const, 1]] as const) {
      for (const seed of [1, 2, 3, 4]) {
        const s = createGame(map, rules, seed);
        if (fixBugs) s.fixBugs = fixBugs;
        const [, , apc, rider] = s.units;
        rider!.carriedBy = apc!.id;
        apc!.cargo = [rider!.id];
        s.players[0]!.charge = 1e9;
        applyAction(s, rules, { type: 'power', which });
        expect(s.units.slice(0, 2).filter((u) => u.hp < 100)).toHaveLength(hit);
      }
    }
  });
});
