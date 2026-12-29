import { describe, expect, it } from 'vitest';
import type { MapDef, UnitTypeId } from '@awm/engine';
import { freeFactories } from '../../src/gba/factory.js';
import { counterPurchase } from '../../src/gba/build-counter.js';
import { newTurn } from '../../src/gba/context.js';
import { enemyHoldings, modeGoal, searchFlood } from '../../src/gba/modes.js';
import { moveByFlood, movePlain, moveToward } from '../../src/gba/move.js';
import { baseDamage } from '../../src/gba/sectors.js';
import { footJoin } from '../../src/gba/service.js';
import { threatened } from '../../src/gba/threat.js';
import { emptyTransport } from '../../src/gba/transport.js';
import { fresh, idx, on, profileWith, unit, type Board, type Game } from './setup.js';

/** The last gaps of the AW1 computer against the decompilation; each case names the routine it follows. */

const AI = { army: 'orangeStar', ai: true } as const;
const three: MapDef['players'] = [AI, { army: 'blueMoon', ai: true }, { army: 'greenEarth', ai: true }];

describe('where an APC or T-Copter goes (canUnloadOnTerrain, gKeepClearPropertyKinds 0x083B7BC0)', () => {
  const meeting = (base: Game) => {
    const b = on(base, ['. . A0 . . . . . H1'], [['tCopter', 0, 0, 0], ['infantry', 0, 5, 0]]);
    b.t.requests.set(2, 2);
    return emptyTransport(b.actor(1, 99));
  };

  it('AW1 refuses only its own bases and ports to a meeting, not its airports (FindFootSoldierPickupCell 0x08061A60)', () => {
    expect(meeting('aw1')).toMatchObject({ dest: 2 });
    expect(meeting('aw2')).toMatchObject({ dest: 3 });
  });

  it('an AW1 T-Copter leaving a property never parks over the sea (MoveTransportToNearestLoadingCell 0x080656A8)', () => {
    const leave = (base: Game) => {
      const b = on(base, ['~ C0 ~ . . . . H1'], [['tCopter', 0, 1, 0]]);
      return emptyTransport(b.actor(1, 99));
    };
    expect(leave('aw1')).toMatchObject({ dest: 3 });
    expect(leave('aw2')).toMatchObject({ dest: 2 });
  });
});

describe('moving toward a target (MoveUnitTowardCell 0x08060044, MoveUnitAlongDistanceMap)', () => {
  const calm = (b: Board) => (b.s.players[0]!.gbaAiProfile = profileWith({ tank: { careful: 0 }, cruiser: { careful: 0 }, lander: { careful: 0 } }));

  it('AW1 does not move when its own tile is out of the target’s reach: the distance reads -1', () => {
    const go = (base: Game) => {
      const b = on(base, ['. . . ~ . H1'], [['tank', 0, 0, 0]]);
      calm(b);
      return moveToward(fresh(b, 1), 4);
    };
    expect(go('aw1')).toBeNull();
    expect(go('aw2')).not.toBeNull();
  });

  it('AW1 never stops a ship on a port when it follows a distance map', () => {
    const go = (base: Game) => {
      const b = on(base, ['~ ~ ~ P0 ~ H1'], [['cruiser', 0, 0, 0]]);
      const a = b.actor(1, 50);
      a.serviceMove = true;
      return movePlain(a, 3);
    };
    expect(go('aw1')).toMatchObject({ dest: 4 });
    expect(go('aw2')).toMatchObject({ dest: 3 });
  });

  it('AW1’s empty Lander does not leave for a port its flood cannot reach (MoveLanderToNearestFreePort)', () => {
    const go = (base: Game) => {
      const b = on(base, ['~ ~ . ~ P0 H1'], [['lander', 0, 0, 0]]);
      calm(b);
      return moveByFlood(fresh(b, 1), 4);
    };
    expect(go('aw1')).toBeNull();
    expect(go('aw2')).not.toBeNull();
  });
});

describe('mode goals', () => {
  const goalOf = (b: Board, mode: number) => {
    const a = fresh(b, 1);
    a.mode = mode;
    return modeGoal(a, searchFlood(a), false);
  };

  it('AW1 breaks a tie between enemy HQs by player number (FindNearestEnemyHq 0x0805FE04)', () => {
    const goal = (base: Game) => goalOf(on(base, ['H2 . . . . . H1'], [['tank', 0, 3, 0]], { players: three }), 1);
    expect(goal('aw1')).toBe(6);
    expect(goal('aw2')).toBe(0);
  });

  it('AW1’s snow shrinks the ship’s search for water near that HQ: the decision ends (MoveUnitToShoalOrPortNear)', () => {
    const goal = (snow: boolean) => {
      const b = on('aw1', ['~ ~ . . . . . H1'], [['cruiser', 0, 0, 0]]);
      if (snow) b.s.weather = 'snow';
      return goalOf(b, 1);
    };
    expect(goal(false)).toBe(1);
    expect(goal(true)).toBe(-2);
  });

  it('AW1 does not list the acting soldier among those to escort: it is off the unit map (ListUntargetedFootSoldiersInRange)', () => {
    const b = on('aw1', ['. . . . . H1'], [['infantry', 0, 0, 0], ['infantry', 0, 3, 0]]);
    expect(goalOf(b, 2)).toBe(3);
  });

  it('AW1’s search rings count the unit table’s range, without the CO’s, and none for a range of 0 (ExtendRangeByAttackRange)', () => {
    const far = (base: Game, type: UnitTypeId) => {
      // Two tiles of land, then sea: every ring shows, valued 120 + its number.
      const b = on(base, ['. . ~ ~ ~ ~ ~ ~ H1'], [[type, 0, 0, 0]], { players: [{ ...AI, co: `${base}:grit` }, { army: 'blueMoon', ai: true }] });
      return Math.max(...searchFlood(fresh(b, 1)));
    };
    expect(far('aw1', 'artillery')).toBe(123);
    expect(far('aw2', 'artillery')).toBe(124);
    expect(far('aw1', 'apc')).toBe(1);
  });

  it('AW1 guards its HQ on tiles its own movement reaches, not on the ring (MoveToDefendHq 0x08065DE4)', () => {
    const goal = (base: Game) => goalOf(on(base, ['~ ~ M H0 . . . H1'], [['cruiser', 0, 0, 0]]), 7);
    expect(goal('aw1')).toBe(1);
    expect(goal('aw2')).toBe(2);
  });

  it('nor does the sector mode, with its grid filled (MoveTowardStrongestEnemySector 0x08065C20)', () => {
    const b = on('aw1', ['~ ~ M . H1'], [['cruiser', 0, 0, 0], ['infantry', 1, 3, 0]]);
    b.s.fixBugs = ['sectorGrid'];
    expect(goalOf(b, 6)).toBe(-1);
  });
});

describe('enemy holdings (CountEnemyProperties, BuildPlayerEnemyMasks)', () => {
  const rows = ['H0 C1 . C2 H1 H2'];

  it('AW1 counts one for every army slot of another team, the absent and the defeated included', () => {
    const holdings = (base: Game) => enemyHoldings(on(base, ['H0 C1 . H1'], []).t);
    expect(holdings('aw1')).toBe(2 + 2);
    expect(holdings('aw2')).toBe(2);
    const b = on('aw1', rows, [], { players: three });
    b.s.players[2]!.defeated = true;
    expect(enemyHoldings(newTurn(b.s, b.rules, 'aw1'))).toBe(2 + 2 + 1);
  });

  it('an absent slot joins the last army’s alliance, as on the cartridge’s 3-army maps (teams 1,2,2,2)', () => {
    const b = on('aw1', rows, [], { players: three });
    b.s.players[2]!.team = b.s.players[1]!.team;
    // For the lone army: two allied enemies and the fourth slot with them.
    expect(enemyHoldings(newTurn(b.s, b.rules, 'aw1'))).toBe(2 + 2 + 1);
    b.s.current = 1;
    expect(enemyHoldings(newTurn(b.s, b.rules, 'aw1'))).toBe(1);
  });
});

describe('a soldier’s join on a property (TryJoinUnitOnProperty)', () => {
  it('AW1 leaves an allied property out (IsCapturablePropertyAt)', () => {
    const join = (base: Game) => {
      const b = on(base, ['. C2 . H1'], [['infantry', 0, 0, 0], ['infantry', 0, 1, 0]], { players: three });
      b.s.players[2]!.team = b.s.players[0]!.team;
      unit(b, 1).hp = 50;
      unit(b, 2).hp = 40;
      return footJoin(fresh(b, 1));
    };
    expect(join('aw1')).toBeNull();
    expect(join('aw2')).toMatchObject({ then: { type: 'join' } });
  });
});

describe('damage estimates with two multipliers (DAMAGE_WITH_CO: unit row, then army)', () => {
  const max = (base: Game, rows: string[], units: [UnitTypeId, number, number, number][]) => {
    const b = on(base, rows, units, { players: [{ ...AI, co: `${base}:max` }, { army: 'blueMoon', ai: true }] });
    b.s.players[0]!.powerState = 'power';
    return b;
  };

  it('AW1 truncates twice (ListEnemyUnitsWorthAttacking)', () => {
    const b = max('aw1', ['. . . H1'], [['tank', 0, 0, 0], ['tank', 1, 1, 0]]);
    // 55 × 170 % = 93, × 110 % = 102; added up it would be 99.
    expect(baseDamage(b.t, unit(b, 1), unit(b, 2))).toBe(102);
  });

  it('and in the counter purchase’s uncountered HP (CalculateUncounteredEnemyHp)', () => {
    const b = max('aw1', ['b0 . . H1'], [['tank', 0, 1, 0], ['tank', 1, 2, 0]]);
    unit(b, 1).hp = 1;
    const own = b.s.units.filter((u) => u.owner === 0);
    expect(counterPurchase({ t: b.t, funds: 100000, own, factories: freeFactories(b.t) })).toBeNull();
  });
});

describe('the threat of an indirect enemy (AddPlayerThreatsToMap: a Fighter’s flood)', () => {
  it('shrinks in AW1’s snow, where flying costs 2', () => {
    const hit = (base: Game, snow: boolean) => {
      const b = on(base, ['. . . . . . . . H1'], [['tank', 0, 0, 0], ['artillery', 1, 4, 0]]);
      if (snow) b.s.weather = 'snow';
      return threatened(fresh(b, 1), idx(b, 1, 0));
    };
    expect([hit('aw1', false), hit('aw1', true)]).toEqual([true, false]);
    expect(hit('aw2', true)).toBe(true);
  });
});

describe('the woods of the threat map in fog (AddPlayerThreatsToMap asks IsCellVisibleToPlayer with the enemy’s number)', () => {
  /** Whether the computer's Tank under Sonja's power counts an enemy in a wood, seen by that sight alone. */
  const counted = (base: Game, enemyPower = false, units: [UnitTypeId, number, number][] = [], enemy: UnitTypeId = 'tank') => {
    const players: MapDef['players'] = [{ ...AI, co: `${base}:sonja` }, { army: 'blueMoon', ai: true, co: `${base}:sonja` }];
    const own = units.map(([type, x, y]): [UnitTypeId, number, number, number] => [type, 0, x, y]);
    const b = on(base, ['. . . . F . . H1', '. . . . . . . .'], [['tank', 0, 0, 0], [enemy, 1, 4, 0], ...own], { players, fog: true });
    b.s.players[0]!.powerState = 'power';
    if (enemyPower) b.s.players[1]!.powerState = 'power';
    return threatened(fresh(b, 1), idx(b, 3, 0));
  };

  it('AW1 reads the enemy CO’s sight into hiding places there, AW2 the computer’s own', () => {
    expect(counted('aw1')).toBe(false);
    expect(counted('aw1', true)).toBe(true);
    expect(counted('aw2')).toBe(true);
  });

  it('counts it all the same with another unit of the team beside it, the deciding one aside, or an aircraft in it', () => {
    expect(counted('aw1', false, [['infantry', 4, 1]])).toBe(true);
    expect(counted('aw1', false, [], 'bCopter')).toBe(true);
    const beside = (): boolean => {
      const b = on('aw1', ['. . . . F . . H1'], [['tank', 0, 3, 0], ['tank', 1, 4, 0]], { players: [{ ...AI, co: 'aw1:sonja' }, { army: 'blueMoon', ai: true }], fog: true });
      b.s.players[0]!.powerState = 'power';
      return threatened(fresh(b, 1), idx(b, 2, 0));
    };
    expect(beside()).toBe(false);
  });
});
