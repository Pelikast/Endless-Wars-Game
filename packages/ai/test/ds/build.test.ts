import { describe, expect, it } from 'vitest';
import { purchase } from '../../src/ds/build.js';
import { weighTypes, type Weighing } from '../../src/ds/build-rate.js';
import { rateSites } from '../../src/ds/sites.js';
import { board } from './setup.js';

const weighing = (b: ReturnType<typeof board>): Weighing => ({ b: rateSites(b.t), any: 1, own: 1, antiAir: 'none' });

describe('Dual Strike AI purchases', () => {
  it('groups the factories by land and rates the pressure around them', () => {
    const b = board(['b0 . . ~ b0 . C-', '. . . ~ . . T1'.replace('T1', '.')], [['tank', 1, 5, 1]]);
    const { sites, groups } = rateSites(b.t);
    expect(sites.map((s) => s.group)).toEqual([0, 1]);
    // Left land: nothing to take, no soldier: no free soldier for it. Right land: a city and an enemy tank.
    expect(groups.map((g) => [g.skipFoot, g.threat])).toEqual([[true, 0], [true, 2]]);
    expect(sites[1]).toMatchObject({ enemies: 1, balance: 2, enemyDistance: 2, propertyMoves: 2 });
  });

  it('buys a soldier first for a land with properties to take', () => {
    const b = board(['b0 . C- . C-', '. . . . H1'], [['infantry', 1, 4, 0]]);
    expect(purchase(b.t)).toEqual({ type: 'build', x: 0, y: 0, unitType: 'infantry' });
  });

  it('answers a factory under pressure from day 2 (AiTurn_TrySiteAction)', () => {
    const b = board(['b0 . . . H1', '. . . . .'], [['tank', 1, 2, 0], ['infantry', 0, 4, 1]], { startingFunds: 30000 });
    b.s.day = 2;
    const buy = purchase(b.t);
    expect(buy).toMatchObject({ type: 'build', x: 0, y: 0 });
    expect(['tank', 'mdTank', 'neotank', 'megatank', 'antiAir', 'mech']).toContain(buy?.type === 'build' ? buy.unitType : '');
  });

  it('with no enemy in sight, prefers the dearest type that hurts infantry, less for each one owned', () => {
    const b = board(['b0 . .', '. . .'], [['tank', 0, 2, 1]]);
    const scores = weighTypes(weighing(b), new Map(), new Map());
    expect(scores.get('megatank')).toBeGreaterThan(scores.get('neotank')!);
    // One Tank owned: x3/4.
    expect(scores.get('tank')).toBe(700 - (700 >> 2));
    expect(scores.has('apc')).toBe(false);
  });

  it('never buys what the game lacks (no Black Bomb or Piperunner in AW2)', () => {
    const b = board(['b0 A0 . C-', '. . . H1'], [['infantry', 1, 3, 1]], { rules: { base: 'aw2' }, startingFunds: 99000 });
    b.s.day = 5;
    const buy = purchase(b.t);
    expect(buy?.type).toBe('build');
    expect(['blackBomb', 'piperunner']).not.toContain(buy?.type === 'build' ? buy.unitType : '');
  });

  it("Easy's purchases: no pressure answer (plain buys), nothing above its price cap", () => {
    const b = board(['b0 . . . H1', '. . . . .'], [['tank', 1, 2, 0], ['infantry', 0, 4, 1]], { startingFunds: 30000 });
    b.s.day = 2;
    b.t.options = { plainBuys: true, maxBuyCost: 9000 };
    const buy = purchase(b.t);
    // The site action would answer the tank with a dear unit; the general pick stays under the cap.
    expect(buy).toMatchObject({ type: 'build', x: 0, y: 0 });
    expect(b.rules.units[buy?.type === 'build' ? buy.unitType : 'megatank']!.cost).toBeLessThanOrEqual(9000);
    const scores = weighTypes(weighing(b), new Map(), new Map([['tank', 100]]));
    expect([...scores.keys()].every((type) => b.rules.units[type]!.cost <= 9000)).toBe(true);
  });
});
