import { describe, expect, it } from 'vitest';
import {
  applyAction,
  canUseTagPower,
  combatantFor,
  createGame,
  firepowerBonus,
  GAME_RULES,
  reachableTiles,
  resolveRuleset,
  tileIndex,
  type MapDef,
  type TerrainId,
} from '../src/index.js';

const rules = resolveRuleset({ base: 'awds' }, GAME_RULES);

function makeMap(row: TerrainId[], extra: Partial<MapDef> = {}): MapDef {
  return {
    formatVersion: 1,
    name: 'test',
    width: row.length,
    height: 1,
    tiles: row.map((terrain) => ({ terrain })),
    units: [],
    players: [{ army: 'os' }, { army: 'bm' }],
    rules: { base: 'awds' },
    ...extra,
  };
}

describe('tag battles (Dual Strike)', () => {
  const tagMap = (extra: Partial<MapDef> = {}) =>
    makeMap(['plain', 'plain', 'plain', 'plain'], {
      players: [{ army: 'os', co: 'awds:andy', tagCo: 'awds:eagle' }, { army: 'bm' }],
      units: [
        { type: 'tank', owner: 0, x: 0, y: 0 },
        { type: 'tank', owner: 1, x: 1, y: 0 },
        { type: 'infantry', owner: 1, x: 3, y: 0 },
      ],
      ...extra,
    });

  it('gives the partner half of the front CO’s charge', () => {
    const s = createGame(tagMap(), rules, 5);
    const p = s.players[0]!;
    expect(p.tag?.co.id).toBe('eagle');
    applyAction(s, rules, { type: 'move', unit: s.units[0]!.id, path: [], then: { type: 'attack', x: 1, y: 0 } });
    expect(p.charge).toBeGreaterThan(0);
    // Player_AddPowerCharge(owner, 1, charge >> 1)
    expect(p.tag!.charge).toBe(p.charge >> 1);
  });

  it('adds 5 good luck per tag star and the pair’s firepower only during a tag power', () => {
    const s = createGame(tagMap(), rules, 5);
    const tank = s.units[0]!;
    // Andy + Eagle: 2 stars, +15 % during a tag power.
    expect(combatantFor(s, rules, tank, 55, 'tank').goodLuck).toBe(10 + 2 * 5);
    expect(firepowerBonus(s, rules, tank)).toBe(0);
    s.players[0]!.tagHalf = 'front';
    expect(firepowerBonus(s, rules, tank)).toBe(15);
  });

  it('swapping outside a tag power ends the turn', () => {
    const s = createGame(tagMap(), rules, 5);
    s.players[0]!.charge = 77;
    const ev = applyAction(s, rules, { type: 'swap' });
    expect(ev.some((e) => e.type === 'swapped')).toBe(true);
    expect(s.current).toBe(1);
    const p = s.players[0]!;
    expect(p.co?.id).toBe('eagle');
    expect(p.tag?.co.id).toBe('andy');
    expect(p.tag?.charge).toBe(77);
    expect(p.charge).toBe(0);
  });

  it('runs both Super CO Powers and gives a second turn with a tag power', () => {
    const s = createGame(tagMap(), rules, 5);
    const p = s.players[0]!;
    expect(canUseTagPower(s, rules, 0)).toBe(false);
    p.charge = 6 * 50; // Andy's Super: 6 stars
    p.tag!.charge = 9 * 50 - 1; // Eagle's: 9 stars, one short
    expect(canUseTagPower(s, rules, 0)).toBe(false);
    p.tag!.charge = 9 * 50;
    expect(canUseTagPower(s, rules, 0)).toBe(true);
    applyAction(s, rules, { type: 'tagPower' });
    expect(p.powerState).toBe('superPower');
    expect(p.tagHalf).toBe('front');
    expect(p.charge).toBe(0);
    const tank = s.units[0]!;
    applyAction(s, rules, { type: 'move', unit: tank.id, path: [], then: { type: 'wait' } });
    expect(tank.done).toBe(true);
    applyAction(s, rules, { type: 'swap' });
    // Same turn, the partner's Super CO Power, every unit ready again.
    expect(s.current).toBe(0);
    expect(p.co?.id).toBe('eagle');
    expect(p.tagHalf).toBe('back');
    expect(p.powerState).toBe('superPower');
    expect(p.charge).toBe(0);
    expect(p.powerUses).toBe(1);
    expect(p.tag?.powerUses).toBe(1);
    expect(tank.done).toBe(false);
    expect(() => applyAction(s, rules, { type: 'swap' })).toThrow();
    applyAction(s, rules, { type: 'endTurn' });
    applyAction(s, rules, { type: 'endTurn' });
    expect(p.powerState).toBe('none');
    expect(p.tagHalf).toBeNull();
  });
});

describe('Oozium (Dual Strike)', () => {
  const oozMap = () =>
    makeMap(['plain', 'plain', 'plain', 'sea'], {
      units: [
        { type: 'oozium', owner: 0, x: 0, y: 0 },
        { type: 'tank', owner: 1, x: 1, y: 0 },
        { type: 'tank', owner: 1, x: 2, y: 0 },
      ],
    });

  it('moves one tile, onto enemy units, without fuel', () => {
    const s = createGame(oozMap(), rules, 1);
    const ooz = s.units[0]!;
    const reach = reachableTiles(s, rules, ooz);
    expect(reach.has(tileIndex(s, 1, 0))).toBe(true);
    expect(reach.has(tileIndex(s, 2, 0))).toBe(false);
    expect(() => applyAction(s, rules, { type: 'move', unit: ooz.id, path: [[1, 0]], then: { type: 'wait' } })).toThrow();
  });

  it('engulfs the enemy unit it moves onto', () => {
    const s = createGame(oozMap(), rules, 1);
    const ooz = s.units[0]!;
    const victim = s.units[1]!.id;
    const ev = applyAction(s, rules, { type: 'move', unit: ooz.id, path: [[1, 0]], then: { type: 'engulf' } });
    expect(ev.some((e) => e.type === 'destroyed' && e.unit === victim)).toBe(true);
    expect([ooz.x, ooz.y]).toEqual([1, 0]);
    expect(ooz.fuel).toBe(99);
    expect(s.units).toHaveLength(2);
  });

  it('is hit through its own chart column and has no CO bonuses', () => {
    const s = createGame(oozMap(), rules, 1);
    applyAction(s, rules, { type: 'endTurn' });
    const tank = s.units[1]!;
    const ev = applyAction(s, rules, { type: 'move', unit: tank.id, path: [], then: { type: 'attack', x: 0, y: 0 } });
    const battle = ev.find((e) => e.type === 'battle');
    expect(battle && battle.type === 'battle' && battle.countered).toBe(false);
    expect(s.units[0]!.hp).toBeLessThan(100);
    expect(firepowerBonus(s, rules, s.units[0]!)).toBe(0);
  });
});
