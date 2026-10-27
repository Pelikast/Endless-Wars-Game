import { describe, expect, it } from 'vitest';
import {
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

  it('applies firepower before the chart minimum in Dual Strike only', () => {
    const weak = { ...plain(100, 1), firepowerBonus: -50 };
    expect(forecastDamage('awds', weak, plain())).toBe(0); // min 1 base, then 0.9 -> 0
    expect(forecastDamage('aw2', weak, plain())).toBe(0);
    const t = { ...plain(100, 1), firepowerBonus: -10 };
    // DS: base max(1, floor(0.9)) = 1 -> 1 * 90 / 100 = 0. AW2: floor(90 * 1 / 100) = 0.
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

describe('rules data', () => {
  it('has the extracted stats', () => {
    expect(GAME_RULES.awds.units.tank).toMatchObject({ cost: 7000, move: 6, ammo: 9, fuel: 70, vision: 3 });
    expect(GAME_RULES.aw2.units.neotank?.cost).toBe(22000);
    expect(GAME_RULES.aw1.units.neotank).toBeUndefined();
    expect(GAME_RULES.aw1.moveCharts.default?.tires?.wood).toBe(4);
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
    applyAction(s, rules, { type: 'endTurn' });
    applyAction(s, rules, { type: 'endTurn' });
    expect(s.day).toBe(2);
    applyAction(s, rules, { type: 'move', unit: inf.id, path: [], then: { type: 'capture' } });
    expect(s.tiles[2]!.owner).toBe(0);
    applyAction(s, rules, { type: 'endTurn' });
    applyAction(s, rules, { type: 'endTurn' });
    expect(s.players[0]!.funds).toBe(1000 + 1000 + 2000);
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
