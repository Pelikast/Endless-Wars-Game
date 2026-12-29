import { describe, expect, it } from 'vitest';
import { applyAction, unitById, type Action, type BugFixes } from '@awm/engine';
import { newActor, newTurn } from '../../src/gba/context.js';
import { landerStep } from '../../src/gba/lander.js';
import { board as rideBoard } from '../../src/gba/ride.js';
import { apcRun, serviceStep } from '../../src/gba/service.js';
import { emptyTransport, loadedTransport, unload } from '../../src/gba/transport.js';
import { gbaNextAction } from '../../src/gba/turn.js';
import { fresh, on, place, unit, type Board } from './setup.js';

/** What the AW1 computer remembers about units aboard and its transports, against the decompilation. */

/** Puts `cargo` aboard `transport` as a load in play leaves it: the cargo keeps the tile it boarded on. */
function stow(b: Board, cargo: number, transport: number): void {
  unit(b, cargo).carriedBy = transport;
  unit(b, transport).cargo.push(cargo);
}

describe('phantoms: a unit loaded in play reads 0x0B, so `flags != 8` lists it where it boarded', () => {
  const fixes: [string, BugFixes | undefined][] = [['as the cartridge', undefined], ['fixed', ['phantomCargo']]];
  const [[, original], [, fixed]] = fixes as [[string, undefined], [string, BugFixes]];
  const set = (b: Board, fixBugs: BugFixes | undefined) => {
    if (fixBugs) b.s.fixBugs = fixBugs;
  };

  it('a unit low on fuel heads for a carried APC (ListSupplyUnitsInRange 0x08061358)', () => {
    const goal = (fixBugs?: BugFixes) => {
      // The APC boarded the Lander at (6,0); the Lander has sailed to (0,1).
      const b = on('aw1', ['. . . . . . . H1', '~ ~ ~ ~ ~ ~ ~ ~'], [['tank', 0, 2, 0], ['apc', 0, 6, 0], ['lander', 0, 0, 1]]);
      stow(b, 2, 3);
      set(b, fixBugs);
      unit(b, 1).aiService = 'supply';
      return serviceStep(fresh(b, 1));
    };
    // Six tiles of move: the APC's boarding tile is reached, and waited on.
    expect(goal(original)).toEqual({ dest: 6, then: { type: 'wait' } });
    expect(goal(fixed)).toBeNull();
  });

  it('an APC supplies the tile beside a carried unit, and forgets its need (FindUnitMostInNeedOfSupply 0x080616C4)', () => {
    const run = (fixBugs?: BugFixes) => {
      const b = on('aw1', ['. . . . . H1', '~ ~ ~ ~ ~ ~'], [['apc', 0, 0, 0], ['infantry', 0, 3, 0], ['tCopter', 0, 5, 1]]);
      stow(b, 2, 3);
      set(b, fixBugs);
      unit(b, 2).aiService = 'supply';
      const a = fresh(b, 1);
      return { out: apcRun(a), served: a.t.served };
    };
    expect(run(original).out).toMatchObject({ then: { type: 'supply' } });
    expect([...run(original).served]).toEqual([2]);
    expect(run(fixed).out).not.toMatchObject({ then: { type: 'supply' } });
  });

  it('a weak soldier "joins" the phantom of its kind: it only walks to the empty tile (TryJoinDamagedUnit 0x080655B8)', () => {
    const join = (fixBugs?: BugFixes) => {
      const b = on('aw1', ['. . . . . H1', '~ ~ ~ ~ ~ ~'], [['infantry', 0, 0, 0], ['infantry', 0, 2, 0], ['tCopter', 0, 5, 1]]);
      stow(b, 2, 3);
      set(b, fixBugs);
      Object.assign(unit(b, 1), { hp: 30, aiService: 'repair' });
      unit(b, 2).hp = 40;
      return serviceStep(fresh(b, 1));
    };
    expect(join(original)).toEqual({ dest: 2, then: { type: 'wait' } });
    expect(join(fixed)).toBeNull();
  });

  it('boarding a phantom APC moves to its empty tile; an eligible transport standing there takes the soldier (FindReachableTransport 0x08066610)', () => {
    const load = (standing: boolean, fixBugs?: BugFixes) => {
      // The APC (slot 2) is aboard the Lander; a second APC may stand on its boarding tile.
      const b = on('aw1', ['. . . . . H1', '~ ~ ~ ~ ~ ~'], [['infantry', 0, 0, 0], ['apc', 0, 2, 0], ['lander', 0, 5, 1]]);
      stow(b, 2, 3);
      set(b, fixBugs);
      if (standing) b.s.units.push({ ...unit(b, 2), id: 4, carriedBy: null, cargo: [] });
      const a = fresh(b, 1);
      a.t.requests.set(1, 1);
      return { out: rideBoard(a), asked: a.t.requests.has(1) };
    };
    expect(load(false, original)).toEqual({ out: { dest: 2, then: { type: 'wait' } }, asked: false });
    expect(load(true, original).out).toEqual({ dest: 2, then: { type: 'load' } });
    expect(load(false, fixed)).toEqual({ out: null, asked: true });
  });

  it('a Lander goes to meet a carried unit that still asks for it (ListUnitsAwaitingLanderInRange)', () => {
    const meet = (fixBugs?: BugFixes) => {
      const b = on('aw1', ['~ ~ ~ ~ ~ ~ s . H1'], [['lander', 0, 0, 0], ['infantry', 0, 7, 0], ['apc', 0, 8, 0]]);
      stow(b, 2, 3);
      set(b, fixBugs);
      const a = fresh(b, 1);
      a.t.requests.set(2, 3);
      return { out: landerStep(a), marked: [...a.t.claims.escort.keys()] };
    };
    // The mark goes to whoever stands on the tile: nobody.
    expect(meet(original)).toMatchObject({ out: { dest: 6 }, marked: [] });
    expect(meet(fixed).out).not.toMatchObject({ dest: 6 });
  });

  it('a unit the map loaded reads 8 and is not listed', () => {
    const b = on('aw1', ['. . . . . . . H1', '~ ~ ~ ~ ~ ~ ~ ~'], [], {
      units: [place('tank', 0, 2, 0), place('lander', 0, 6, 1, 0, [{ type: 'apc' }])],
    });
    expect(b.s.units[2]).toMatchObject({ carriedBy: 2, mapCargo: true });
    unit(b, 1).aiService = 'supply';
    expect(serviceStep(fresh(b, 1))).toBeNull();
  });
});

describe('an order at a phantom’s tile stays one the rules allow', () => {
  it('a copter does not board a full Cruiser standing where its APC phantom is', () => {
    const b = on('aw1', ['P0 . . . . H1', '~ ~ ~ ~ ~ ~'], [], {
      units: [place('tCopter', 0, 3, 0), place('apc', 0, 0, 0), place('lander', 0, 5, 1), place('cruiser', 0, 0, 0, 0, [{ type: 'tCopter' }, { type: 'bCopter' }])],
    });
    stow(b, 2, 3);
    unit(b, 1).aiService = 'supply';
    expect(serviceStep(fresh(b, 1))).not.toMatchObject({ then: { type: 'load' } });
  });
});

describe('reserved places (aiReservedPlaces), which the transport routines test instead of the cargo', () => {
  /** An APC the map loaded, a soldier asking for a ride. */
  const loadedByTheMap = (fixBugs?: BugFixes) => {
    const b = on('aw1', ['. . . . . . . H1'], [], { units: [place('apc', 0, 0, 0, 0, [{ type: 'infantry' }]), place('infantry', 0, 3, 0)] });
    if (fixBugs) b.s.fixBugs = fixBugs;
    return b;
  };

  it('an AW1 computer sees a transport the map loaded as empty, unless fixed (`loadedByMap`)', () => {
    const roles = (b: Board) => {
      const a = fresh(b, 1);
      a.t.requests.set(3, 1);
      return { empty: emptyTransport(a) !== null, loaded: loadedTransport(a) !== null };
    };
    expect(roles(loadedByTheMap())).toEqual({ empty: true, loaded: false });
    expect(roles(loadedByTheMap(['loadedByMap']))).toEqual({ empty: false, loaded: true });
  });

  it('a soldier looking for a ride corrects the count of one it cannot use (FindReachableTransport)', () => {
    const b = loadedByTheMap();
    const a = fresh(b, 3);
    a.t.requests.set(3, 1);
    expect(rideBoard(a)).toBeNull();
    expect(a.t.reserved.get(1)).toBe(1);
  });

  it('boarding reserves a place, and the unit keeps the count only while it differs from the cargo', () => {
    const b = on('aw1', ['. . . . . . . . . . . . . . H1'], [['infantry', 0, 0, 0], ['apc', 0, 2, 0]]);
    const a = fresh(b, 1);
    a.t.requests.set(1, 1);
    expect(rideBoard(a)).toEqual({ dest: 2, then: { type: 'load' } });
    expect(a.t.reserved.get(2)).toBe(1);
    const action: Action = { type: 'move', unit: 1, path: [[1, 0], [2, 0]], then: { type: 'load' }, memo: { at: 0, reserved: [[2, 1]] } };
    applyAction(b.s, b.rules, action);
    expect(unitById(b.s, 2)!.aiReserved).toBeUndefined();
  });

  it('an empty APC with a place still reserved moves to its drop tile and unloads nothing (TryUnloadTransport 0x08064960)', () => {
    const b = on('aw1', ['. . . . C- . . . . . . . H1'], [['apc', 0, 1, 0]]);
    unit(b, 1).aiReserved = 1;
    const t = newTurn(b.s, b.rules, 'aw1');
    expect(unload(newActor(t, unit(b, 1), 0))).toEqual({ dest: 5, then: { type: 'wait' } });
    expect(t.reserved.get(1)).toBe(0);
  });

  it('a Lander with no place reserved meets the waiting units, whatever it carries (DecideLanderAction)', () => {
    const step = (fixBugs?: BugFixes) => {
      const b = on('aw1', ['~ ~ ~ ~ s . C- H1'], [], { units: [place('lander', 0, 0, 0, 0, [{ type: 'infantry' }]), place('infantry', 0, 5, 0)] });
      if (fixBugs) b.s.fixBugs = fixBugs;
      const a = fresh(b, 1);
      a.t.requests.set(3, 3);
      landerStep(a);
      return [...a.t.claims.escort.keys()];
    };
    expect(step()).toEqual([3]);
    expect(step(['loadedByMap'])).toEqual([]);
  });
});

describe('the service state a decision clears (unit +9 bits 0-2)', () => {
  const play = (b: Board) => {
    const a = gbaNextAction(b.s, b.rules, 'aw1');
    applyAction(b.s, b.rules, a);
    return a;
  };

  it('a unit that joins because it is weak no longer needs repairs (TryJoinDamagedUnit)', () => {
    const b = on('aw1', ['. . . . . . . . . . . . . . . H1'], [['tank', 0, 0, 0], ['tank', 0, 2, 0]]);
    Object.assign(unit(b, 1), { hp: 40, aiService: 'repair' });
    Object.assign(unit(b, 2), { hp: 40, done: true });
    expect(play(b)).toMatchObject({ unit: 1, then: { type: 'join' }, memo: { served: [1] } });
    expect(unit(b, 2).aiService).toBeUndefined();
  });

  it('a unit an APC supplies no longer needs it (TrySupplyUnitInReach)', () => {
    const b = on('aw1', ['. . . . . . . . . . . . . . . H1'], [['apc', 0, 0, 0], ['tank', 0, 3, 0]]);
    Object.assign(unit(b, 2), { fuel: 10, done: true, aiService: 'supply' });
    expect(play(b)).toMatchObject({ unit: 1, then: { type: 'supply' }, memo: { served: [2] } });
    expect(unit(b, 2).aiService).toBeUndefined();
  });

  it('a copter boarding a Cruiser drops its need and its request (MoveUnitToSupply 0x080653E8)', () => {
    const b = on('aw1', ['~ ~ ~ ~ ~ H1'], [['bCopter', 0, 0, 0], ['cruiser', 0, 3, 0]]);
    Object.assign(unit(b, 1), { fuel: 10, aiService: 'supply', aiRide: 2 });
    const a = fresh(b, 1);
    a.t.requests.set(1, 2);
    expect(serviceStep(a)).toEqual({ dest: 3, then: { type: 'load' } });
    expect([[...a.t.served], a.t.requests.has(1), a.t.reserved.get(2)]).toEqual([[1], false, 1]);
  });
});

describe('the walk of repairs (MoveUnitToRepair, ListRepairPropertiesInRange)', () => {
  it('AW1 compares the way there with the unit’s own movement: a CO’s bonus only helps the walk', () => {
    const b = on('aw1', ['~ ~ ~ ~ ~ ~ ~ P0 H1'], [['cruiser', 0, 0, 0]], {
      players: [{ army: 'orangeStar', ai: true, co: 'aw1:drake' }, { army: 'blueMoon', ai: true }],
    });
    Object.assign(unit(b, 1), { hp: 30, aiService: 'repair' });
    const a = fresh(b, 1, 0);
    a.threat = new Uint8Array(9);
    a.threat[7] = 1;
    // Seven tiles, one more than a Cruiser's 6: not ordered there outright, so the threatened port is avoided.
    a.row = { ...a.row, careful: 99 };
    expect(serviceStep(a)).toEqual({ dest: 6, then: { type: 'wait' } });
  });
});

describe('the purchases of a turn (RunAiProduction: one attempt per factory free at its start)', () => {
  it('spends its attempts across the decisions', () => {
    const b = on('aw1', ['b0 b0 . . . . . . H1'], []);
    const first = gbaNextAction(b.s, b.rules, 'aw1');
    expect(first).toMatchObject({ type: 'build', memo: { buysLeft: 1 } });
    applyAction(b.s, b.rules, first);
    b.s.players[0]!.gbaAiMemory!.buysLeft = 0;
    expect(gbaNextAction(b.s, b.rules, 'aw1').type).toBe('endTurn');
  });
});
