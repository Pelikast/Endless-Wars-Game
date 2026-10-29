import { describe, expect, it } from 'vitest';
import { createGame, GAME_RULES, resolveRuleset, type Action, type GameState, type MapDef, type UnitAi, type UnitTypeId } from '@awm/engine';
import { pickDirectAttack } from '../../src/ds/attack.js';
import { newActor, newTurn, type AiBehaviour } from '../../src/ds/context.js';
import { COST_VALUE, attackScore } from '../../src/ds/score.js';
import { orderSite } from '../../src/ds/targets.js';
import { buildThreat } from '../../src/ds/threat.js';
import { dsNextAction } from '../../src/ds/turn.js';
import { map } from '../maps.js';

/** A game whose first unit (player 0's) carries the map's computer-player settings. */
function game(rows: string[], units: [UnitTypeId, number, number, number][], ai: UnitAi = {}, extra: Partial<MapDef> = {}) {
  const m = map(rows, units, extra);
  m.units[0] = { ...m.units[0]!, ...ai };
  const rules = resolveRuleset(m.rules, GAME_RULES);
  return { s: createGame(m, rules, 1), rules };
}

/** The tile a move ends on (null for another action). */
const at = (s: GameState, a: Action) => {
  if (a.type !== 'move') return null;
  const u = s.units.find((v) => v.id === a.unit)!;
  const [x, y] = a.path[a.path.length - 1] ?? [u.x, u.y];
  return y * s.width + x;
};

const FIELD = ['. . . . . . . . . . . .', '. . . . . . . . . . . .', '. . . . . . . . . . . H1'];

describe("Dual Strike AI: the map's orders (Map_PlacePredeployedUnits)", () => {
  it('order 7 holds the position: no move, no attack on an enemy two tiles off', () => {
    const units: [UnitTypeId, number, number, number][] = [['tank', 0, 2, 1], ['infantry', 1, 4, 1]];
    const free = game(FIELD, units, { aiOrder: 0 });
    expect(dsNextAction(free.s, free.rules)).toMatchObject({ type: 'move', unit: 1, then: { type: 'attack' } });
    const held = game(FIELD, units, { aiOrder: 7 });
    expect(dsNextAction(held.s, held.rules).type).toBe('endTurn');
  });

  it('order 7 still takes a safe hit on a neighbour from its own tile (AiUnit_AdjustAction)', () => {
    const { s, rules } = game(FIELD, [['tank', 0, 2, 1], ['infantry', 1, 3, 1]], { aiOrder: 7 });
    expect(dsNextAction(s, rules)).toMatchObject({ type: 'move', unit: 1, path: [], then: { type: 'attack', x: 3, y: 1 } });
  });

  it('order 9 walks onto its target tile, then stays there', () => {
    const units: [UnitTypeId, number, number, number][] = [['tank', 0, 0, 0], ['infantry', 1, 11, 0]];
    const { s, rules } = game(FIELD, units, { aiOrder: 9, aiTarget: { x: 4, y: 2 } });
    const a = dsNextAction(s, rules);
    expect(at(s, a)).toBe(2 * s.width + 4);
    const there = game(FIELD, [['tank', 0, 4, 2], units[1]!], { aiOrder: 9, aiTarget: { x: 4, y: 2 } });
    expect(dsNextAction(there.s, there.rules).type).toBe('endTurn');
  });

  it('order 2 marches on the enemy HQ while order 0 chases the nearest enemy', () => {
    const rows = ['. . . . . . . . . . . . . . . .', '. . . . . . . . . . . . . . . .', '. . . . . . . . . . . . . . . H1'];
    const units: [UnitTypeId, number, number, number][] = [['tank', 0, 7, 1], ['infantry', 1, 0, 0]];
    const hq = game(rows, units, { aiOrder: 2 });
    const toHq = at(hq.s, dsNextAction(hq.s, hq.rules))!;
    expect(toHq % hq.s.width).toBeGreaterThan(7);
    const chase = game(rows, units, { aiOrder: 0 });
    expect(at(chase.s, dsNextAction(chase.s, chase.rules))! % chase.s.width).toBeLessThan(7);
  });

  it('order 8 leaves a gun within fire of its target, its own tile here (AiUnit_FindFiringTile)', () => {
    const { s, rules } = game(FIELD, [['artillery', 0, 5, 1], ['infantry', 1, 11, 0]], { aiOrder: 8, aiTarget: { x: 5, y: 1 } });
    const end = at(s, dsNextAction(s, rules))!;
    expect(Math.abs((end % s.width) - 5) + Math.abs(Math.floor(end / s.width) - 1)).toBe(2);
  });

  it('keeps an order the map gives over the drawn one', () => {
    const { s, rules } = game(FIELD, [['rockets', 0, 0, 0], ['infantry', 1, 11, 0]], { aiOrder: 6, aiRoamsFar: false });
    const t = newTurn(s, rules);
    const a = newActor(t, s.units[0]!);
    expect([a.order, a.roamsFar]).toEqual([6, false]);
  });
});

describe('Dual Strike AI behaviours (Player.aiBehaviour)', () => {
  /** Our tank can hit the enemy tank only from (1, 0), under the enemy artillery's fire. */
  const exposed = () => game(['. . . . . .'], [['tank', 0, 0, 0], ['tank', 1, 2, 0], ['artillery', 1, 4, 0]]);
  const actor = (b: ReturnType<typeof exposed>, behaviour: AiBehaviour) => {
    const a = newActor(newTurn(b.s, b.rules, behaviour), b.s.units[0]!);
    buildThreat(a);
    return a;
  };

  it('Defense refuses a risky trade that General takes (COST_VALUE)', () => {
    const b = exposed();
    expect(pickDirectAttack(actor(b, 'general'))).toMatchObject({ dest: 1, then: { type: 'attack', x: 2, y: 0 } });
    expect(pickDirectAttack(actor(b, 'defense'))).toBeNull();
    expect(attackScore(actor(b, 'defense'), 1, b.s.units[1]!, COST_VALUE)).toBe(0);
  });

  it('Strike sees no danger, Assault ignores direct attackers only', () => {
    const b = exposed();
    const sum = (x: Uint8Array) => x.reduce((n, v) => n + v, 0);
    const general = actor(b, 'general');
    expect(sum(general.threat.max)).toBeGreaterThan(0);
    expect(sum(general.threat.sum)).toBeGreaterThan(0);
    const strike = actor(b, 'strike');
    expect(sum(strike.threat.max) + sum(strike.threat.sum)).toBe(0);
    const assault = actor(b, 'assault');
    expect([sum(assault.threat.max), sum(assault.threat.sum)]).toEqual([0, sum(general.threat.sum)]);
  });

  it('rolls the danger limits low in Defense and high in Assault (AiProfile_Build)', () => {
    const b = exposed();
    const limit = (behaviour: AiBehaviour) => newTurn(b.s, b.rules, behaviour).profile.units.tank!.maxLimit;
    // Template 0, Tank: base 40, spread 30.
    expect([limit('defense'), limit('assault')]).toEqual([25, 55]);
  });

  it("Defense soldiers do not strike first; the turn's other phases still fight", () => {
    const rows = ['. . . . .'];
    const units: [UnitTypeId, number, number, number][] = [['infantry', 0, 0, 0], ['infantry', 1, 2, 0]];
    const { s, rules } = game(rows, units);
    expect(dsNextAction(s, rules, 'general')).toMatchObject({ then: { type: 'attack' } });
    expect(dsNextAction(s, rules, 'defense')).toMatchObject({ then: { type: 'attack' } });
  });

  it("leans a retreat toward its order's fallback site: the enemy without an enemy HQ, an own property without an HQ", () => {
    const rows = ['. . . . . . . . . .', 'C0 . . . . . . . . .'];
    const units: [UnitTypeId, number, number, number][] = [['tank', 0, 5, 0], ['infantry', 1, 9, 0], ['infantry', 1, 1, 0]];
    const site = (order: number) => {
      const { s, rules } = game(rows, units, { aiOrder: order });
      const a = newActor(newTurn(s, rules), s.units[0]!);
      buildThreat(a);
      return orderSite(a);
    };
    // Order 2 with no enemy HQ chases the nearest enemy it hurts (the later one on equal cost).
    expect([9, 1]).toContain(site(2) % 10);
    expect(site(2)).not.toBe(5);
    // Order 6 with no own HQ defends the own city an enemy walks near.
    expect(site(6)).toBe(10);
  });
});
