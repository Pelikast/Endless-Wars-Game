import { describe, expect, it } from 'vitest';
import {
  ActionError,
  applyAction,
  createGame,
  forecastDamage,
  GAME_RULES,
  reachableTiles,
  resolveBattle,
  resolveRuleset,
  seedRng,
  shownHp,
  tileIndex,
  type Combatant,
  type MapDef,
  type TerrainId,
  type Unit,
  pickWeapon,
  powerCost,
  terrainDefense10,
  unitCost,
} from '../src/index.js';

const plain = (hp = 100, chart = 55): Combatant => ({
  hp,
  chart,
  firepowerBonus: 0,
  counterBonus: 0,
  defenseBonus: 0,
  terrainDefense10: 10,
  goodLuck: 10,
  badLuck: 0,
});

describe('combat formulas', () => {
  it('shows HP rounded up', () => {
    expect([0, 1, 10, 11, 55, 100].map(shownHp)).toEqual([0, 1, 1, 2, 6, 10]);
  });

  it('forecasts 10 HP infantry vs infantry on plain at 49% in every game', () => {
    for (const g of ['aw1', 'aw2', 'awds'] as const) expect(forecastDamage(g, plain(), plain())).toBe(49);
  });

  it('applies the chart minimum after all firepower in Dual Strike, after the unit row in AW2', () => {
    const weak = { ...plain(100, 1), firepowerBonus: -50 };
    expect(forecastDamage('awds', weak, plain())).toBe(0); // min 1 base, then 0.9 -> 0
    expect(forecastDamage('aw2', weak, plain())).toBe(0);
    // Army-wide -10: DS max(1, floor(0.9)) = 1. AW2: row max(1, 1) = 1, then floor(90 * 1 / 100) = 0.
    const t = { ...plain(100, 1), firepowerBonus: -10, globalFirepower: -10 };
    expect(forecastDamage('awds', t, { ...plain(), terrainDefense10: 0 })).toBe(1);
    expect(forecastDamage('aw2', t, { ...plain(), terrainDefense10: 0 })).toBe(0);
  });

  it('caps defense at 200 in Dual Strike only', () => {
    const tough = { ...plain(), defenseBonus: 150, terrainDefense10: 40 };
    expect(forecastDamage('awds', plain(), tough)).toBe(0);
    expect(forecastDamage('aw2', plain(), tough)).toBe(0);
  });

  it('rolls luck within 0-9 on top of the base damage', () => {
    const rng = seedRng(1);
    for (let i = 0; i < 200; i++) {
      const r = resolveBattle('awds', plain(), plain(), false, rng);
      expect(r.defenderHpLost).toBeGreaterThanOrEqual(49);
      expect(r.defenderHpLost).toBeLessThanOrEqual(Math.floor((90 * 64) / 100));
    }
  });

  it('counters with the HP left after the first strike', () => {
    const rng = seedRng(7);
    const noLuck = (c: Combatant) => ({ ...c, goodLuck: 1 });
    const r = resolveBattle('awds', noLuck(plain()), noLuck(plain()), true, rng);
    expect(r.defenderHp).toBe(51);
    // 6 shown HP: floor(55 * 6 / 10) = 33, * 90 / 100 = 29
    expect(r.attackerHpLost).toBe(29);
  });
});

describe('AW1 combat (0x08022BD0, 0x0802329C, 0x080234A0)', () => {
  const sure = (c: Combatant): Combatant => ({ ...c, goodLuck: 1 });

  it('counters without luck, scaled by the exact HP left', () => {
    // 55 x 10 / 10 = 55, 10 % stopped by the plain: 49 lost, 51 left.
    // Counter: 51 x 55 / 100 = 28, 10 % stopped: 25 (AW2 would use 6 shown HP).
    const r = resolveBattle('aw1', sure(plain()), sure(plain()), true, seedRng(1));
    expect(r).toMatchObject({ defenderHp: 51, attackerHp: 75 });
    expect(forecastDamage('aw1', plain(), plain())).toBe(49);
  });

  it('multiplies the unit row, the army bonus and the target’s damage taken', () => {
    // Kanbei: army +20 / +20. 55 x 100 % x 120 % = 66, taken 80 %: 52; plain 10 %: 46.
    const kanbei = { ...plain(), firepowerBonus: 20, globalFirepower: 20, defenseBonus: 20, globalDefense: 20 };
    expect(forecastDamage('aw1', kanbei, kanbei)).toBe(46);
    // Max's power: row +70, army +10: 75 x 170 % = 127, x 110 % = 139; no terrain.
    const max = { ...plain(100, 75), firepowerBonus: 80, globalFirepower: 10 };
    expect(forecastDamage('aw1', max, { ...plain(), terrainDefense10: 0 })).toBe(139);
  });

  it('adds luck after the HP scaling, with Sonja’s fixed penalty', () => {
    const sonja = { ...plain(10), goodLuck: 25, luckPenalty: 15 };
    const hits = new Set<number>();
    const rng = seedRng(7);
    for (let i = 0; i < 300; i++) hits.add(resolveBattle('aw1', sonja, plain(), false, rng).defenderHpLost);
    // 1 shown HP: 55 / 10 = 5, then -15..+9 luck, floored at 0, then 90 %.
    expect(Math.max(...hits)).toBe(12);
    expect(Math.min(...hits)).toBe(0);
  });
});

describe('AW1 COs (table 0x08284980)', () => {
  const cos = GAME_RULES.aw1.cos;

  it('reads every CO with one power and its cost in funds', () => {
    expect(Object.keys(cos)).toHaveLength(12);
    expect(cos.andy).toMatchObject({ powerCharge: 30000, superStars: 0 });
    expect(cos.sami?.powerCharge).toBe(25000);
    expect(cos.kanbei?.blocks[0]).toMatchObject({ costPercent: 20, firepower: 20, defense: 20 });
    expect(cos.max?.blocks[0].stats?.indirectCombat).toEqual({ firepower: -10, defense: -10, range: -1 });
    expect(cos.drake?.blocks[0].stats?.navy).toEqual({ move: 1, terrain: 20 });
    expect(cos.eagle?.blocks[1]).toMatchObject({ firepower: -20, defense: -30, unitBonus: 'UnitNonInfantryMove' });
    expect(cos.sturm?.blocks[1].activate).toBe('MeteorStrike');
  });

  it('plays Kanbei’s prices, Drake’s navy terrain and the funds meter', () => {
    const rules = resolveRuleset({ base: 'aw1' }, GAME_RULES);
    const map = makeMap(['sea', 'sea', ['base', 0], ['hq', 0], ['hq', 1]], {
      rules: { base: 'aw1' },
      players: [{ army: 'os', co: 'aw1:kanbei', funds: 5000 }, { army: 'bm', co: 'aw1:drake' }],
      units: [{ type: 'cruiser', owner: 1, x: 0, y: 0 }],
    });
    const s = createGame(map, rules, 1);
    expect(unitCost(s, rules, 0, 'infantry')).toBe(1200);
    expect(powerCost(s, rules, 0, 'power')).toBe(50000);
    s.players[0]!.powerUses = 2;
    expect(powerCost(s, rules, 0, 'power')).toBe(70000);
    // Sea has no stars; Drake's ships get 2.
    expect(terrainDefense10(s, rules, s.units[0]!, 'sea')).toBe(20);
  });

  it('drops Sturm’s meteor on an enemy unit, sparing his own', () => {
    const rules = resolveRuleset({ base: 'aw1' }, GAME_RULES);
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
      const s = createGame(map, rules, seed);
      s.players[0]!.charge = 1e9;
      applyAction(s, rules, { type: 'power', which: 'power' });
      expect(s.units.map((u) => u.hp)).toEqual([20, 20, 100]);
    }
  });

  // PickMeteorTargetByValue 0x0806334C walks the enemies' slots, carried units included, at their boarding tile.
  it('centres AW1’s meteor on a carried unit’s boarding tile, unless phantom units are fixed', () => {
    const rules = resolveRuleset({ base: 'aw1' }, GAME_RULES);
    const map = makeMap([...Array<TerrainId>(14).fill('plain'), ['hq', 0], ['hq', 1]], {
      rules: { base: 'aw1' },
      players: [{ army: 'os', co: 'aw1:sturm' }, { army: 'bm', co: 'aw1:andy' }],
      units: [
        { type: 'tank', owner: 1, x: 3, y: 0 },
        { type: 'tank', owner: 1, x: 7, y: 0 },
        { type: 'apc', owner: 1, x: 12, y: 0 },
        { type: 'infantry', owner: 1, x: 5, y: 0 },
      ],
    });
    for (const [fixBugs, hit] of [[undefined, 2], [['phantomCargo'] as const, 1]] as const) {
      for (const seed of [1, 2, 3, 4]) {
        const s = createGame(map, rules, seed);
        if (fixBugs) s.fixBugs = fixBugs;
        const [, , apc, rider] = s.units;
        rider!.carriedBy = apc!.id;
        apc!.cargo = [rider!.id];
        s.players[0]!.charge = 1e9;
        applyAction(s, rules, { type: 'power', which: 'power' });
        expect(s.units.slice(0, 2).filter((u) => u.hp < 100)).toHaveLength(hit);
      }
    }
  });
});

describe('defeat', () => {
  it('hands the buildings to whoever took the HQ, back to neutral after a rout', () => {
    const rules = resolveRuleset({ base: 'awds' }, GAME_RULES);
    const map = makeMap(['plain', ['hq', 1], ['city', 1], 'plain', ['city', 2], ['hq', 0], ['hq', 2]], {
      players: [{ army: 'os' }, { army: 'bm' }, { army: 'ge' }],
      units: [
        { type: 'infantry', owner: 0, x: 0, y: 0 },
        { type: 'tank', owner: 0, x: 3, y: 0 },
        { type: 'infantry', owner: 2, x: 4, y: 0, hp: 10 },
        { type: 'infantry', owner: 1, x: 2, y: 0 },
      ],
    });
    const s = createGame(map, rules, 1);
    // Blue Moon's HQ falls to Orange Star: its city goes with it, the HQ becomes a city.
    s.tiles[1]!.capturePoints = 5;
    applyAction(s, rules, { type: 'move', unit: s.units[0]!.id, path: [[1, 0]], then: { type: 'capture' } });
    expect(s.players[1]!.defeated).toBe(true);
    expect([s.tiles[1]!.terrain, s.tiles[1]!.owner, s.tiles[2]!.owner]).toEqual(['city', 0, 0]);
    // Green Earth loses its last unit: its city turns neutral, its HQ a neutral city.
    applyAction(s, rules, { type: 'move', unit: s.units[1]!.id, path: [], then: { type: 'attack', x: 4, y: 0 } });
    expect(s.players[2]!.defeated).toBe(true);
    expect([s.tiles[4]!.owner, s.tiles[6]!.owner, s.tiles[6]!.terrain]).toEqual([null, null, 'city']);
  });
});

describe('join', () => {
  /** Two Infantry side by side, the first joins the second. */
  const joined = (base: 'aw1' | 'aw2', joiner: number, target: number, { ai = false, fixBugs = false } = {}) => {
    const rules = resolveRuleset({ base }, GAME_RULES);
    const map = makeMap(['plain', 'plain', ['hq', 0], ['hq', 1]], {
      rules: { base },
      players: [{ army: 'os', ai }, { army: 'bm' }],
      units: [
        { type: 'infantry', owner: 0, x: 0, y: 0, hp: joiner },
        { type: 'infantry', owner: 0, x: 1, y: 0, hp: target },
        { type: 'infantry', owner: 1, x: 3, y: 0 },
      ],
    });
    const s = createGame(map, rules, 1);
    if (fixBugs) s.fixBugs = true;
    const [u, o] = s.units;
    const funds = s.players[0]!.funds;
    applyAction(s, rules, { type: 'move', unit: u!.id, path: [[1, 0]], then: { type: 'join' } });
    return { hp: o!.hp, refund: s.players[0]!.funds - funds };
  };

  it('gives the shown HP sum in AW1, at most 10, and refunds the rest (0x08026470), in both variants', () => {
    for (const fixBugs of [false, true]) {
      for (const ai of [false, true]) {
        expect(joined('aw1', 41, 41, { ai, fixBugs })).toEqual({ hp: 100, refund: 0 });
        expect(joined('aw1', 15, 31, { ai, fixBugs })).toEqual({ hp: 60, refund: 0 });
      }
      // The executor tests no target HP: 10 + 3 shown, three HP refunded at a tenth of 1000 each.
      expect(joined('aw1', 25, 95, { ai: true, fixBugs })).toEqual({ hp: 100, refund: 300 });
    }
  });

  it('lets only a computer army join a unit showing 10 HP in AW1, as the cartridge does (0x08024638)', () => {
    for (const fixBugs of [false, true]) expect(() => joined('aw1', 25, 95, { fixBugs })).toThrow('cannot join');
  });

  it('adds the exact HP in AW2 and refuses a target showing 10 HP, to a computer army too', () => {
    expect(joined('aw2', 41, 41)).toEqual({ hp: 82, refund: 0 });
    for (const ai of [false, true]) expect(() => joined('aw2', 25, 95, { ai })).toThrow('cannot join');
  });
});

describe('weapon choice', () => {
  // DS Combatant_PickWeapon: the primary weapon only when it deals more damage than the secondary one.
  it('shoots infantry with the machine gun, keeping the ammo, and vehicles with the cannon', () => {
    for (const base of ['aw1', 'aw2', 'awds'] as const) {
      const rules = resolveRuleset({ base }, GAME_RULES);
      const map = makeMap(['plain', 'plain', 'plain', 'plain'], {
        players: [{ army: 'os' }, { army: 'bm' }],
        units: [
          { type: 'tank', owner: 0, x: 0, y: 0 },
          { type: 'infantry', owner: 1, x: 1, y: 0 },
          { type: 'tank', owner: 0, x: 3, y: 0 },
          { type: 'recon', owner: 1, x: 2, y: 0 },
        ],
      });
      const s = createGame(map, rules, 1);
      const [tank, inf, tank2, recon] = s.units;
      expect(pickWeapon(rules, tank!, inf!)).toEqual({ weapon: 'secondary', chart: rules.units.tank!.secondary!.infantry });
      expect(pickWeapon(rules, tank!, recon!)?.weapon).toBe('primary');
      // A B-Copter on infantry: machine gun too.
      expect(pickWeapon(rules, { ...tank!, type: 'bCopter' }, inf!)?.weapon).toBe('secondary');
      applyAction(s, rules, { type: 'move', unit: tank!.id, path: [], then: { type: 'attack', x: 1, y: 0 } });
      expect(tank!.ammo).toBe(rules.units.tank!.ammo);
      // 75% on 10 HP infantry on a plain: far more than the cannon's 35% would do.
      expect(shownHp(inf!.hp)).toBeLessThanOrEqual(4);
      applyAction(s, rules, { type: 'move', unit: tank2!.id, path: [], then: { type: 'attack', x: 2, y: 0 } });
      expect(tank2!.ammo).toBe(rules.units.tank!.ammo - 1);
    }
  });
});

describe('rules data', () => {
  it('has the extracted stats', () => {
    expect(GAME_RULES.awds.units.tank).toMatchObject({ cost: 7000, move: 6, ammo: 9, fuel: 70, vision: 3 });
    expect(GAME_RULES.aw2.units.neotank?.cost).toBe(22000);
    expect(GAME_RULES.aw1.units.neotank).toBeUndefined();
    // AW1 movement reads the CO blocks' charts (3), not the unit table rows (4).
    expect(GAME_RULES.aw1.moveCharts.default?.tires?.wood).toBe(3);
    expect(GAME_RULES.aw2.moveCharts.default?.tires?.wood).toBe(3);
    expect(Object.keys(GAME_RULES.awds.cos)).toHaveLength(27);
    expect(Object.keys(GAME_RULES.aw2.cos)).toHaveLength(19);
  });

  it('mixes games: an AW1 Tank fights a DS Megatank with the nearest chart', () => {
    const r = resolveRuleset({ base: 'awds', units: { tank: 'aw1' } }, GAME_RULES);
    expect(r.units.tank?.from).toBe('aw1');
    expect(r.units.tank?.primary?.megatank).toBe(GAME_RULES.awds.units.tank?.primary?.megatank);
    expect(r.units.antiAir?.primary?.bCopter).toBe(105);
    const old = resolveRuleset({ base: 'aw2', units: { antiAir: 'aw1' } }, GAME_RULES);
    expect(old.units.antiAir?.primary?.bCopter).toBe(120);
    expect(old.units.megatank).toBeUndefined();
  });
});

function makeMap(row: (TerrainId | [TerrainId, number])[], extra: Partial<MapDef> = {}): MapDef {
  return {
    formatVersion: 1,
    name: 'test',
    width: row.length,
    height: 1,
    tiles: row.map((t) => (Array.isArray(t) ? { terrain: t[0], owner: t[1] } : { terrain: t })),
    units: [],
    players: [{ army: 'os' }, { army: 'bm' }],
    rules: { base: 'awds' },
    ...extra,
  };
}

describe('game flow', () => {
  const rules = resolveRuleset({ base: 'awds' }, GAME_RULES);

  it('captures a city in two turns and earns income', () => {
    const map = makeMap([['hq', 0], 'plain', 'city', 'plain', ['hq', 1]], {
      units: [
        { type: 'infantry', owner: 0, x: 1, y: 0 },
        { type: 'infantry', owner: 1, x: 4, y: 0 },
      ],
    });
    const s = createGame(map, rules, 1);
    expect(s.players[0]!.funds).toBe(1000);
    const inf = s.units[0]!;
    applyAction(s, rules, { type: 'move', unit: inf.id, path: [[2, 0]], then: { type: 'capture' } });
    expect(s.tiles[2]!.capturePoints).toBe(10);
    // The unit carries what it has taken (the games' capture progress, which their computer players read).
    expect(inf.capture).toBe(10);
    applyAction(s, rules, { type: 'endTurn' });
    applyAction(s, rules, { type: 'endTurn' });
    expect(s.day).toBe(2);
    applyAction(s, rules, { type: 'move', unit: inf.id, path: [], then: { type: 'capture' } });
    expect(s.tiles[2]!.owner).toBe(0);
    expect(inf.capture).toBe(0);
    applyAction(s, rules, { type: 'endTurn' });
    applyAction(s, rules, { type: 'endTurn' });
    expect(s.players[0]!.funds).toBe(1000 + 1000 + 2000);
  });

  it('resets a capture when the capturing unit is destroyed: the next unit starts from the full score', () => {
    const map = makeMap([['hq', 0], 'plain', 'city', 'plain', ['hq', 1]], {
      units: [
        { type: 'infantry', owner: 0, x: 1, y: 0 },
        { type: 'infantry', owner: 0, x: 0, y: 0 },
        { type: 'tank', owner: 1, x: 4, y: 0 },
      ],
    });
    const s = createGame(map, rules, 1);
    const [first, second, tank] = s.units as [Unit, Unit, Unit];
    applyAction(s, rules, { type: 'move', unit: first.id, path: [[2, 0]], then: { type: 'capture' } });
    expect(s.tiles[2]!.capturePoints).toBe(10);
    applyAction(s, rules, { type: 'endTurn' });
    first.hp = 1;
    applyAction(s, rules, { type: 'move', unit: tank.id, path: [[3, 0]], then: { type: 'attack', x: 2, y: 0 } });
    expect(s.units.some((u) => u.id === first.id)).toBe(false);
    expect(s.tiles[2]!.capturePoints).toBe(20);
    applyAction(s, rules, { type: 'endTurn' });
    applyAction(s, rules, { type: 'move', unit: second.id, path: [[1, 0], [2, 0]], then: { type: 'capture' } });
    expect(s.tiles[2]!.owner).toBe(null);
    expect(s.tiles[2]!.capturePoints).toBe(10);
  });

  it('wins by capturing the HQ', () => {
    const map = makeMap([['hq', 0], 'plain', ['hq', 1]], {
      units: [
        { type: 'infantry', owner: 0, x: 1, y: 0 },
        { type: 'mech', owner: 1, x: 0, y: 0 },
      ],
    });
    const s = createGame(map, rules, 1);
    const inf = s.units[0]!;
    applyAction(s, rules, { type: 'move', unit: inf.id, path: [[2, 0]], then: { type: 'capture' } });
    applyAction(s, rules, { type: 'endTurn' });
    applyAction(s, rules, { type: 'endTurn' });
    const ev = applyAction(s, rules, { type: 'move', unit: inf.id, path: [], then: { type: 'capture' } });
    expect(ev.some((e) => e.type === 'gameOver')).toBe(true);
    expect(s.winnerTeam).toBe(0);
  });

  it('refuses unknown actions and follow-ups instead of skipping them', () => {
    const map = makeMap([['hq', 0], 'plain', 'plain', ['hq', 1]], {
      units: [
        { type: 'infantry', owner: 0, x: 1, y: 0 },
        { type: 'infantry', owner: 1, x: 2, y: 0 },
      ],
    });
    const s = createGame(map, rules, 1);
    const inf = s.units[0]!;
    expect(() => applyAction(s, rules, { type: 'fly' } as never)).toThrow(ActionError);
    expect(s.current).toBe(0);
    expect(() => applyAction(structuredClone(s), rules, { type: 'move', unit: inf.id, path: [], then: { type: 'fly' } as never })).toThrow(
      ActionError,
    );
    expect(inf.done).toBe(false);
  });

  it('moves within movement cost and blocks enemies', () => {
    const map = makeMap(['plain', 'wood', 'mountain', 'plain', 'plain', 'plain'], {
      units: [
        { type: 'tank', owner: 0, x: 0, y: 0 },
        { type: 'infantry', owner: 0, x: 3, y: 0 },
      ],
    });
    const s = createGame(map, rules, 1);
    const reach = reachableTiles(s, rules, s.units[0]!);
    expect(reach.has(tileIndex(s, 1, 0))).toBe(true);
    expect(reach.has(tileIndex(s, 2, 0))).toBe(false); // treads cannot climb mountains
    const inf = reachableTiles(s, rules, s.units[1]!);
    expect(inf.get(tileIndex(s, 2, 0))?.cost).toBe(2);
  });

  it('charges the meter and fires Andy’s Hyper Repair', () => {
    const map = makeMap(['plain', 'plain', 'plain'], {
      players: [{ army: 'os', co: 'awds:andy' }, { army: 'bm' }],
      units: [
        { type: 'tank', owner: 0, x: 0, y: 0, hp: 50 },
        { type: 'tank', owner: 1, x: 1, y: 0 },
      ],
    });
    const s = createGame(map, rules, 3);
    s.players[0]!.charge = 150; // 3 stars at 50
    applyAction(s, rules, { type: 'power', which: 'power' });
    expect(s.units[0]!.hp).toBe(70);
    expect(s.players[0]!.powerFirepower).toBe(10);
    expect(s.players[0]!.charge).toBe(0);
  });

  it('replays identically from the same seed and actions', () => {
    const map = makeMap(['plain', 'plain', 'plain', 'plain'], {
      units: [
        { type: 'tank', owner: 0, x: 0, y: 0 },
        { type: 'tank', owner: 1, x: 3, y: 0 },
      ],
    });
    const play = () => {
      const s = createGame(map, rules, 42);
      applyAction(s, rules, { type: 'move', unit: 1, path: [[1, 0], [2, 0]], then: { type: 'attack', x: 3, y: 0 } });
      applyAction(s, rules, { type: 'endTurn' });
      applyAction(s, rules, { type: 'move', unit: 2, path: [], then: { type: 'attack', x: 2, y: 0 } });
      return JSON.stringify(s);
    };
    expect(play()).toBe(play());
  });
});

describe('a destroyed pipe seam in AW2', () => {
  // Emulator, Foul Play: the broken seam's tile code becomes 1, "Plain", with one star.
  const rules = resolveRuleset({ base: 'aw2' }, GAME_RULES);
  const strip = (middle: TerrainId, type: 'infantry' | 'mech' | 'tank' | 'recon') =>
    createGame(
      {
        formatVersion: 1,
        name: 'seam',
        width: 3,
        height: 1,
        tiles: [{ terrain: 'plain' }, { terrain: middle }, { terrain: 'plain' }],
        units: [{ type, owner: 0, x: 0, y: 0 }],
        players: [{ army: 'orangeStar' }, { army: 'blueMoon' }],
        rules: { base: 'aw2' },
      },
      rules,
      1,
    );

  it('is crossed at the cost of a plain, with one star, by every ground move type', () => {
    for (const type of ['infantry', 'mech', 'tank', 'recon'] as const) {
      const open = strip('brokenSeam', type);
      const plainCost = reachableTiles(strip('plain', type), rules, strip('plain', type).units[0]!).get(2)!.cost;
      expect(reachableTiles(open, rules, open.units[0]!).get(2)?.cost).toBe(plainCost);
      expect(terrainDefense10(open, rules, open.units[0]!, 'brokenSeam')).toBe(10);
      const standing = strip('pipeSeam', type);
      expect(reachableTiles(standing, rules, standing.units[0]!).has(1)).toBe(false);
    }
  });

  it('costs what a plain costs in every weather chart', () => {
    for (const chart of Object.values(rules.moveCharts)) {
      for (const [type, row] of Object.entries(chart ?? {})) expect(row.brokenSeam, type).toBe(row.plain);
    }
  });
});
