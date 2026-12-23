import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createGame,
  defenseBonus,
  firepowerBonus,
  forecastDamage,
  GAME_RULES,
  resolveBattle,
  resolveBattleWith,
  resolveRuleset,
  seedRng,
  tileIndex,
  type Combatant,
  type GameId,
  type MapDef,
  type MapStructure,
  type MapUnitPlacement,
} from '../src/index.js';

// Session 39 damage review: each case reproduces a difference found against the
// games' code (DS: sturmds decompilation, AW2: aw2bhr decompilation).

const side = (over: Partial<Combatant> = {}): Combatant => ({
  hp: 100,
  chart: 55,
  firepowerBonus: 0,
  counterBonus: 0,
  defenseBonus: 0,
  terrainDefense10: 10,
  goodLuck: 1,
  badLuck: 0,
  ...over,
});

function game(base: GameId, units: MapUnitPlacement[], extra: Partial<MapDef> = {}) {
  const w = 6;
  const map: MapDef = {
    formatVersion: 1,
    name: 'test',
    width: w,
    height: 1,
    tiles: Array.from({ length: w }, () => ({ terrain: 'plain' })),
    units,
    players: [{ army: 'orangeStar' }, { army: 'blueMoon' }],
    rules: { base },
    ...extra,
  };
  const rules = resolveRuleset(map.rules, GAME_RULES);
  return { s: createGame(map, rules, 5), rules };
}

describe('map objects and pipe seams take no luck', () => {
  // DS Combat_CalcDamageToTarget / AW2 sub_080251D8: the HP lost is the damage before luck.
  it('a Md Tank always takes 55 HP off a seam or a minicannon, whatever the seed', () => {
    for (const base of ['awds', 'aw2'] as const) {
      const seen = new Set<number>();
      for (let seed = 1; seed <= 12; seed++) {
        const { s, rules } = game(base, [{ type: 'mdTank', owner: 0, x: 0, y: 0 }], {
          tiles: [{ terrain: 'plain' }, { terrain: 'pipeSeam' }, ...Array.from({ length: 4 }, () => ({ terrain: 'plain' as const }))],
        });
        s.rng = seedRng(seed);
        const before = s.tiles[tileIndex(s, 1, 0)]!.hp;
        applyAction(s, rules, { type: 'move', unit: s.units[0]!.id, path: [], then: { type: 'attack', x: 1, y: 0 } });
        seen.add(before - s.tiles[tileIndex(s, 1, 0)]!.hp);
      }
      expect([...seen]).toEqual([55]);
    }
    const structures: MapStructure[] = [{ type: 'minicannon', x: 1, y: 0, facing: 'down', owner: 1 }];
    const hp = new Set<number>();
    for (let seed = 1; seed <= 12; seed++) {
      const { s, rules } = game('awds', [{ type: 'mdTank', owner: 0, x: 0, y: 0 }], {
        tiles: [{ terrain: 'plain' }, { terrain: 'structure' }, ...Array.from({ length: 4 }, () => ({ terrain: 'plain' as const }))],
        structures,
      });
      s.rng = seedRng(seed);
      applyAction(s, rules, { type: 'move', unit: s.units[0]!.id, path: [], then: { type: 'attack', x: 1, y: 0 } });
      hp.add(s.structures[0]!.hp);
    }
    expect([...hp]).toEqual([99 - 55]);
  });
});

describe('Counter Break keeps the counter bonus on the defender', () => {
  // DS Combat_SimulateBattle / AW2 sub_08024F20: isCounter follows the role, not the order.
  it('the attacker never gets its own counter bonus when the defender strikes first', () => {
    for (const g of ['awds', 'aw2'] as const) {
      const plain = resolveBattle(g, side(), side(), true, seedRng(1), true);
      const kanbei = resolveBattle(g, side({ counterBonus: 50 }), side(), true, seedRng(1), true);
      expect(kanbei).toEqual(plain);
      // The defender's counter bonus does apply to its first strike.
      const sonja = resolveBattle(g, side(), side({ counterBonus: 50 }), true, seedRng(1), true);
      expect(sonja.attackerHpLost).toBeGreaterThan(plain.attackerHpLost);
      expect(plain.attackerHpLost).toBe(49);
      // The attacker answers with the HP it has left: 6 shown HP.
      expect(plain.defenderHpLost).toBe(29);
    }
  });
});

describe('AW2 firepower (sub_08043070, sub_08024C58)', () => {
  it('scales the chart by the unit row first, then by the counter and army-wide bonuses', () => {
    // Kanbei's Samurai Spirit counter: row +50, counter +50, Tank on Tank (55).
    // floor(55 * 150 / 100) = 82, then floor(150 * 82 / 100) = 123 (one product would give 110).
    const kanbei = side({ firepowerBonus: 50, counterBonus: 50, terrainDefense10: 0 });
    const r = resolveBattle('aw2', side({ hp: 10, terrainDefense10: 0 }), kanbei, true, seedRng(1));
    expect(r.attackerHpLost).toBe(123);
    expect(forecastDamage('aw2', { ...kanbei, counterBonus: 0, globalFirepower: 30 }, side({ terrainDefense10: 0 }))).toBe(
      Math.floor((130 * Math.floor((55 * 120) / 100)) / 100),
    );
    // The row keeps a minimum of 1; the army-wide part has none.
    expect(forecastDamage('aw2', side({ chart: 1, firepowerBonus: -10 }), side({ terrainDefense10: 0 }))).toBe(1);
    expect(forecastDamage('aw2', side({ chart: 1, firepowerBonus: -10, globalFirepower: -10 }), side({ terrainDefense10: 0 }))).toBe(0);
  });

  it('a CO power adds 10 defense but no flat firepower (sub_08044534)', () => {
    for (const [base, fire] of [['aw2', 0], ['awds', 10]] as const) {
      const { s, rules } = game(base, [{ type: 'tank', owner: 0, x: 0, y: 0 }, { type: 'tank', owner: 1, x: 3, y: 0 }], {
        players: [{ army: 'orangeStar', co: `${base}:andy` }, { army: 'blueMoon' }],
      });
      s.players[0]!.charge = 1_000_000;
      applyAction(s, rules, { type: 'power', which: 'power' });
      expect(firepowerBonus(s, rules, s.units[0]!)).toBe(fire);
      expect(defenseBonus(s, rules, s.units[0]!, 'tank')).toBe(10);
    }
  });
});

describe('AW2 forecast against the real damage', () => {
  // Forecast sub_08024DDC: attack, defence, shown HP. Hit sub_08024E60: attack, shown HP, defence.
  it('a 1 HP Neotank shows 10 on a full Artillery on a plain and takes 9', () => {
    const neotank = side({ hp: 10, chart: 115 });
    const artillery = side({ chart: 0 });
    expect(forecastDamage('aw2', neotank, artillery)).toBe(10);
    expect(resolveBattleWith('aw2', neotank, artillery, false, () => 0).defenderHpLost).toBe(9);
  });
});

describe('War Bonds (DS DamageToFunds)', () => {
  it('pays Sasha on her counters too, at the victim’s own prices', () => {
    const { s, rules } = game('awds', [{ type: 'tank', owner: 0, x: 0, y: 0 }, { type: 'tank', owner: 1, x: 1, y: 0 }], {
      players: [{ army: 'orangeStar', co: 'awds:colin' }, { army: 'blueMoon', co: 'awds:sasha' }],
    });
    s.players[1]!.powerState = 'superPower';
    const funds = s.players[1]!.funds;
    const tank = s.units[0]!;
    const before = Math.ceil(tank.hp / 10);
    applyAction(s, rules, { type: 'move', unit: tank.id, path: [], then: { type: 'attack', x: 1, y: 0 } });
    const lost = before - Math.ceil(tank.hp / 10);
    expect(lost).toBeGreaterThan(0);
    // Colin's Tank: 700 per HP x 80% = 560, half of it per shown HP lost.
    expect(s.players[1]!.funds - funds).toBe(Math.floor((560 * lost * 50) / 100));
  });
});
