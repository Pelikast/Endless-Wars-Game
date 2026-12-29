import { describe, expect, it } from 'vitest';
import { applyAction, type MapCargo, type MapDef, type UnitTypeId } from '@awm/engine';
import { STAY } from '../../src/ds/context.js';
import { fillMoves } from '../../src/ds/range.js';
import { pickAttack } from '../../src/gba/attack.js';
import { gbaPurchase } from '../../src/gba/build.js';
import { newActor, newTurn, type Actor } from '../../src/gba/context.js';
import { fallback } from '../../src/gba/fallback.js';
import { footGoal } from '../../src/gba/foot.js';
import { FALLBACK, modeGoal, propertyGoal, runMode, searchFlood } from '../../src/gba/modes.js';
import { canStop, moveLimit } from '../../src/gba/move.js';
import { tryUsePower } from '../../src/gba/power.js';
import { moveOf } from '../../src/gba/ride.js';
import { serviceStep } from '../../src/gba/service.js';
import { unload } from '../../src/gba/transport.js';
import { gbaNextAction } from '../../src/gba/turn.js';
import { sideSuits } from '../../src/gba/zones.js';
import { board, idx, profileWith, type Board } from './setup.js';

/** The AW1 computer against the decompilation (advance-wars-decomp); each case names the routine it follows, and AW2 beside it. */

type Game = 'aw1' | 'aw2';
type Placed = [UnitTypeId, number, number, number];
const on = (base: Game, rows: string[], units: Placed[], extra: Partial<MapDef> = {}) => board(rows, units, { rules: { base }, ...extra });
const place = (type: UnitTypeId, owner: number, x: number, y: number, aiMode?: number, cargo?: MapCargo[]) => ({
  type, owner, x, y, ...(aiMode !== undefined ? { aiMode } : {}), ...(cargo ? { cargo } : {}),
});
const unit = (b: Board, id: number) => b.s.units.find((u) => u.id === id)!;
/** An actor taken after the board was changed by hand. */
const fresh = (b: Board, id: number, roll = 99): Actor => {
  const a = newActor(newTurn(b.s, b.rules, b.t.game), unit(b, id), 0);
  a.roll = roll;
  return a;
};
const players = (base: Game, co: string): MapDef['players'] => [{ army: 'orangeStar', ai: true, co: `${base}:${co}` }, { army: 'blueMoon', ai: true }];

describe('soldiers’ claims (DecideFootSoldierAction 0x08064C44, CountOwnUnitsByRole 0x0805EFCC)', () => {
  const goalWith = (base: Game, soldiers: number, carried: boolean, claimed: number) => {
    const units = [
      ...Array.from({ length: soldiers }, (_, i) => place('infantry', 0, i, 1)),
      ...(carried ? [place('apc', 0, 9, 1, undefined, [{ type: 'infantry' }])] : []),
    ];
    const b = board(['. C- . . C- . . . . H1', '. . . . . . . . . .'], [], { rules: { base }, units });
    b.t.claims.foot[idx(b, 1, 0)] = claimed;
    const a = b.actor(1);
    return footGoal(a, searchFlood(a), false);
  };

  it('AW1 keeps a quota of 0 (soldiers / divisor), where AW2 falls back to profile[0x00]', () => {
    // Two soldiers over a divisor of 5: the claimed city is full in AW1.
    expect(goalWith('aw1', 2, false, 1)).toBe(4);
    expect(goalWith('aw2', 2, false, 1)).toBe(1);
  });

  it('counts a carried soldier in the quota', () => {
    // Four on the board and one aboard: 5 / 5 = 1, the city claimed once still takes this one.
    expect(goalWith('aw1', 4, true, 1)).toBe(1);
  });

  it('a divisor of 0 gives a quota of 0 (__divsi3)', () => {
    const b = on('aw1', ['. C- . . C- H1'], [['infantry', 0, 0, 0]]);
    b.t.profile = profileWith({}, { footClaimDivisor: 0 });
    b.t.claims.foot[1] = 1;
    const a = b.actor(1);
    expect(footGoal(a, searchFlood(a), false)).toBe(4);
  });

  it('mode 3 counts carried units of the class too (ChooseNearestPropertyTarget)', () => {
    const goal = (base: Game, divisor: number, claimed: number) => {
      const b = board(['C- . . . C- H1', '. . . . ~ ~'], [], { rules: { base }, units: [place('tank', 0, 1, 1, 3), place('lander', 0, 5, 1, 0, [{ type: 'tank' }])] });
      b.t.profile = profileWith({}, { propertyClaimDivisor: divisor });
      b.t.claims.direct[0] = claimed;
      const a = b.actor(1);
      return propertyGoal(a, searchFlood(a), false);
    };
    expect(goal('aw1', 3, 2)).toBe(0);
    expect(goal('aw2', 3, 2)).toBe(4);
    // A divisor of 0: a quota of 0 in AW1.
    expect(goal('aw1', 0, 1)).toBe(4);
  });
});

describe('mode 6 (MoveTowardStrongestEnemySector 0x08065C20; BuildSectorInfluenceMap 0x080696C4 has no caller)', () => {
  const goal = (base: Game, fix: boolean) => {
    const b = on(base, ['. . . . F . . . H1'], [['tank', 0, 0, 0], ['tank', 1, 6, 0]]);
    if (fix) b.s.fixBugs = ['sectorGrid'];
    const a = b.actor(1);
    a.mode = 6;
    return modeGoal(a, searchFlood(a), false);
  };

  it('always falls back in AW1, whose sector grid is never filled; the fix reads it as AW2', () => {
    expect(goal('aw1', false)).toBe(FALLBACK);
    expect(goal('aw1', true)).toBe(4);
    expect(goal('aw2', false)).toBe(4);
  });
});

describe('fog: the unit map of a computer player holds every unit (RefreshMapUnits 0x08023EB0)', () => {
  /** An enemy Infantry in a wood three tiles off: the army does not see it. */
  const hidden = (base: Game) => on(base, ['. . . F . . H1'], [['tank', 0, 0, 0], ['infantry', 1, 3, 0]], { fog: true });

  it('blocks the movement range and the floods, and nothing stops on it (ExpandMovementRangeToCell, CanAiUnitStopAtCell 0x0806049C)', () => {
    const facts = (base: Game) => {
      const b = hidden(base);
      const a = b.actor(1);
      return [a.moves.reach.has(3), a.moves.reach.has(4), canStop(a, 3), fillMoves(b.t, a.u, 0, 110, true)[3]! >= 0];
    };
    expect(facts('aw1')).toEqual([false, false, false, false]);
    expect(facts('aw2')).toEqual([true, true, true, true]);
  });

  it('but is no target: the attack list tests visibility (BuildAiTargetList)', () => {
    const b = hidden('aw1');
    expect(pickAttack(b.actor(1, 99))).toBeNull();
  });
});

describe('going to supply (MoveUnitToSupply 0x080653E8)', () => {
  const low = (b: Board, id = 1) => {
    unit(b, id).fuel = 3;
    unit(b, id).aiService = 'supply';
    return serviceStep(fresh(b, id));
  };

  it('an APC lists itself first and stays (ListSupplyUnitsInRange 0x08061358)', () => {
    const b = on('aw1', ['C0 . . . . . . H1'], [['apc', 0, 3, 0]]);
    expect(low(b)).toBe(STAY);
  });

  it('with no supplier at hand, a land unit’s sources include its HQ (ListSupplySourcesInRange 0x0806145C), not only the repair list', () => {
    const b = on('aw1', ['C0 . . . . . . H0 . . H1'], [['tank', 0, 5, 0]]);
    b.s.tiles[0]!.terrain = 'city';
    expect(low(b)).toEqual({ dest: 7, then: { type: 'wait' } });
  });

  it('goes to an own APC in its reach and ring before any property', () => {
    const b = on('aw1', ['. . C0 . . . . . . H1'], [['tank', 0, 3, 0], ['apc', 0, 7, 0]]);
    // The APC is 4 tiles off (reach 3 with fuel 3, then the ring): first attempt.
    expect(low(b)).toEqual({ dest: 6, then: { type: 'wait' } });
  });

  it('second attempt: a far APC competes with the properties, the nearest wins', () => {
    const b = on('aw1', ['. . . . . . . . . . . . . . . H1'], [['tank', 0, 0, 0], ['apc', 0, 12, 0]]);
    unit(b, 1).aiService = 'supply';
    expect(serviceStep(fresh(b, 1))).toEqual({ dest: 6, then: { type: 'wait' } });
  });

  it('finds nothing: no action, the phase goes on (no repair list stands in)', () => {
    // A lab is not in gTerrainSupplyPropertyKinds, an APC is no source of a copter.
    const b = on('aw1', ['C0 . . . . . . H1'], [['bCopter', 0, 3, 0]]);
    expect(low(b)).toBeNull();
  });

  it('a copter boards an own Cruiser with a free slot within its move; far off only an empty one is a source', () => {
    const near = on('aw1', ['. . ~ ~ ~ ~'], [['bCopter', 0, 0, 0], ['cruiser', 0, 4, 0]]);
    unit(near, 1).fuel = 5;
    unit(near, 1).aiService = 'supply';
    expect(serviceStep(fresh(near, 1))).toEqual({ dest: 4, then: { type: 'load' } });
    const far = (cargo: MapCargo[]) => {
      const b = board(['~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~'], [], {
        rules: { base: 'aw1' }, units: [place('bCopter', 0, 0, 0), place('cruiser', 0, 12, 0, 0, cargo)],
      });
      unit(b, 1).aiService = 'supply';
      return serviceStep(fresh(b, 1));
    };
    expect(far([])).toEqual({ dest: 6, then: { type: 'wait' } });
    expect(far([{ type: 'bCopter' }])).toBeNull();
  });
});

describe('the queues (StartAiFootSoldierPhase 0x08063D1C, SortAiUnitQueue 0x0806417C)', () => {
  it('AW1 does not sort the soldiers of phase 8: slot order', () => {
    const first = (base: Game) => {
      const b = on(base, ['H0 . . . . . . . . . . . . . . . . C- . H1'], [['mech', 0, 1, 0], ['infantry', 0, 3, 0]]);
      return gbaNextAction(b.s, b.rules, base);
    };
    expect(first('aw1')).toMatchObject({ unit: 1 });
    expect(first('aw2')).toMatchObject({ unit: 2 });
  });

  it('AW1 sorts by the type’s own movement, without the CO’s bonus', () => {
    // Drake's Sub moves 6 instead of 5: ahead of the Md Tank in AW2, level with it (slot order) in AW1.
    const first = (base: Game) => {
      const b = on(base, ['. . . . . . . H1', '~ ~ ~ ~ ~ ~ ~ ~'], [['mdTank', 0, 0, 0], ['sub', 0, 0, 1], ['infantry', 1, 1, 0], ['lander', 1, 1, 1]], { players: players(base, 'drake') });
      return gbaNextAction(b.s, b.rules, base);
    };
    expect(first('aw1')).toMatchObject({ unit: 1 });
    expect(first('aw2')).toMatchObject({ unit: 2 });
  });

  it('AW1 reads the same movement for the move limit and the rides (GetMovementPointsLimitedByFuel 0x0805F1F8, RequestTransportIfFaster 0x08063068)', () => {
    const limit = (base: Game) => {
      const b = on(base, ['~ ~ ~ ~'], [['cruiser', 0, 0, 0]], { players: players(base, 'drake') });
      return moveLimit(b.actor(1));
    };
    expect([limit('aw1'), limit('aw2')]).toEqual([6, 7]);
    const apc = (base: Game) => moveOf(on(base, ['. . .'], [], { players: players(base, 'sami') }).t, 'apc', 0);
    expect([apc('aw1'), apc('aw2')]).toEqual([6, 7]);
  });
});

describe('turn start', () => {
  it('rain selects the fog table in AW2 only (RunNextAiStep 0x08068524 reads the fog flag alone)', () => {
    const fog = (base: Game) => {
      const b = on(base, ['. .'], [['tank', 0, 0, 0]]);
      b.s.weather = 'rain';
      return newTurn(b.s, b.rules, base).fog;
    };
    expect([fog('aw1'), fog('aw2')]).toEqual([false, true]);
  });
});

describe('composition purchase (ExcludeUnbuildableAiUnitTypes 0x080677F8)', () => {
  it('AW1 has no airport veto on Missiles and Fighter', () => {
    const buy = (base: Game) => {
      const rows = { missiles: { buyWeight: 50 } };
      const b = on(base, ['H0 b0 . . . . . . H1'], [['infantry', 0, 3, 0], ['infantry', 0, 4, 0], ['infantry', 0, 5, 0], ['infantry', 0, 6, 0], ['infantry', 0, 7, 0]], { startingFunds: 20000 });
      const p = profileWith(rows, { apcQuota: 0, apcQuotaAirport: 0, counterMoneyMax: 0 });
      for (const [type, row] of Object.entries(p.rows)) if (type !== 'missiles') row.buyWeight = 0;
      b.t.profile = p;
      return gbaPurchase(b.t);
    };
    expect(buy('aw1')).toMatchObject({ unitType: 'missiles' });
    expect(buy('aw2')).toBeNull();
  });
});

describe('unloading (TryUnloadTransport 0x08064960)', () => {
  /** A loaded APC at (1,0); what is claimed once it has dropped. */
  const claims = (base: Game, rows: string[]) => {
    const b = on(base, rows, [['apc', 0, 1, 0], ['infantry', 0, 0, 0]]);
    applyAction(b.s, b.rules, { type: 'move', unit: 2, path: [[1, 0]], then: { type: 'load' } });
    const t = newTurn(b.s, b.rules, base);
    const out = unload(newActor(t, unit(b, 1), 10));
    return { out, claimed: [...t.claims.foot].flatMap((n, i) => (n ? [i] : [])) };
  };

  it('AW1 claims the property the transport stops on, none when it stops on open ground', () => {
    const open = claims('aw1', ['. . . . C- . . . . . . . H1']);
    expect(open.out).toMatchObject({ dest: 5, then: { drops: [{ unit: 2, x: 4, y: 0 }] } });
    expect(open.claimed).toEqual([]);
    expect(claims('aw2', ['. . . . C- . . . . . . . H1']).claimed).toEqual([4]);
  });

  it('AW1 claims the stop cell when it is a property', () => {
    const own = claims('aw1', ['. . . . C- C0 . . . . . . H1']);
    expect(own.out).toMatchObject({ dest: 5, then: { drops: [{ unit: 2, x: 4, y: 0 }] } });
    expect(own.claimed).toEqual([5]);
  });
});

describe('mode 4 (MoveTowardEnemyWorthAttacking 0x08065ADC)', () => {
  it('AW1’s move by the unit’s own costs ends the decision: no second try by plain distance', () => {
    const out = (base: Game) => {
      const b = on(base, ['= = = = = = =', '. . . . . . .'], [['recon', 0, 0, 0], ['infantry', 1, 6, 0]]);
      const a = b.actor(1, 5);
      a.mode = 4;
      // Every tile but (0,1) and (1,1) is threatened: (1,1) is nearer by plain distance only.
      a.threat = new Uint8Array(14).fill(1);
      a.threat[7] = a.threat[8] = 0;
      return runMode(a);
    };
    expect(out('aw1')).toBe(STAY);
    expect(out('aw2')).toEqual({ dest: 8, then: { type: 'wait' } });
  });
});

describe('enemy HQ of the cargo routines (FindEnemyHqInPropertySet 0x080625AC)', () => {
  // The army's island: its HQ and 30 cities (31 entries), then the group's end marker; the enemy HQ comes 33rd.
  const row = ['H0', ...Array.from({ length: 30 }, () => 'C-'), '~', 'H1'].join(' ');
  const found = (base: Game, fix: boolean) => {
    const b = board([row], [], { rules: { base }, units: [place('tank', 0, 5, 0, 1)] });
    if (fix) b.s.fixBugs = ['hqLimit'];
    return sideSuits(b.t, unit(b, 1), 0);
  };

  it('AW1 reads the first 32 entries of the property set only, unless fixed', () => {
    expect(found('aw1', false)).toBe(false);
    expect(found('aw1', true)).toBe(true);
    expect(found('aw2', false)).toBe(true);
  });
});

describe('escorts (ListUntargetedFootSoldiersInRange 0x08061008)', () => {
  it('AW1 lists the soldiers row by row, the last on ties; AW2 by slot', () => {
    const goal = (base: Game) => {
      const b = on(base, ['. . . . . H1', '. . . . . .'], [['tank', 0, 0, 0], ['infantry', 0, 2, 1], ['infantry', 0, 3, 0]]);
      const a = b.actor(1);
      a.mode = 2;
      return modeGoal(a, searchFlood(a), false);
    };
    expect([goal('aw1'), goal('aw2')]).toEqual([8, 3]);
  });
});

describe('waiting beside a shore (SetCellIfFreeOfUnitAndProperty 0x080631C0)', () => {
  it('AW1 refuses every property, the army’s own too', () => {
    const wait = (base: Game) => {
      const b = board(['H0 . . C0 s ~ ~ ~ s . H1', '. . . . s ~ P0 ~ s . .'], [], { rules: { base }, units: [place('tank', 0, 1, 1), place('lander', 0, 6, 0)] });
      return fallback(b.actor(1, 99));
    };
    expect(wait('aw2')).toEqual({ dest: 3, then: { type: 'wait' } });
    expect(wait('aw1')).toBe(STAY);
  });
});

describe('CO power hooks', () => {
  it('Andy counts a hurt unit on board (ShouldUsePowerToRepair 0x08063274)', () => {
    const used = (base: Game) => {
      const b = board(['. . . H1'], [], { rules: { base }, players: players(base, 'andy'), units: [place('apc', 0, 0, 0, undefined, [{ type: 'infantry' }])] });
      b.s.players[0]!.charge = 1_000_000;
      b.s.units.find((u) => u.carriedBy !== null)!.hp = 40;
      return tryUsePower(b.t, 'first', 0, 0) !== null;
    };
    expect([used('aw1'), used('aw2')]).toEqual([true, false]);
  });

  it('AW1 Olaf uses his power under the map’s own snow, not under a passing one (ShouldAiUseSnowPower 0x080632D4)', () => {
    const used = (extra: Partial<MapDef>, passing: boolean) => {
      const b = on('aw1', ['. . . H1'], [['tank', 0, 0, 0]], { players: players('aw1', 'olaf'), ...extra });
      b.s.players[0]!.charge = 1_000_000;
      if (passing) {
        b.s.weather = 'snow';
        b.s.weatherDaysLeft = 2;
      }
      return tryUsePower(b.t, 'first', 0, 0) !== null;
    };
    expect(used({ weather: 'snow' }, false)).toBe(true);
    expect(used({}, false)).toBe(true);
    expect(used({}, true)).toBe(false);
    expect(used({ randomWeather: true }, true)).toBe(false);
  });
});
