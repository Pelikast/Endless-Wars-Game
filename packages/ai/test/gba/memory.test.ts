import { describe, expect, it } from 'vitest';
import { applyAction, unitById, type Action, type MapDef, type UnitTypeId } from '@awm/engine';
import { newActor, newTurn } from '../../src/gba/context.js';
import { enemyHoldings, frontier } from '../../src/gba/modes.js';
import { emptyTransport, unload } from '../../src/gba/transport.js';
import { gbaNextAction } from '../../src/gba/turn.js';
import { board, idx, type Board } from './setup.js';

/** The AW1 computer's memory across the decisions of a turn (RunNextAiStep 0x08068524, StartAiTurn 0x08068308). */

type Placed = [UnitTypeId, number, number, number];
const aw1 = (rows: string[], units: Placed[], extra: Partial<MapDef> = {}): Board => board(rows, units, { rules: { base: 'aw1' }, ...extra });
const next = (b: Board) => gbaNextAction(b.s, b.rules, 'aw1');
const unit = (b: Board, id: number) => unitById(b.s, id)!;

/** Plays the computer's turn, `through` seeing the state between two actions. */
function playTurn(b: Board, through: () => void = () => {}): Action[] {
  const me = b.s.current;
  const actions: Action[] = [];
  while (b.s.current === me && b.s.winnerTeam === null) {
    const a = next(b);
    actions.push(a);
    applyAction(b.s, b.rules, a);
    through();
    if (actions.length > 200) throw new Error('the turn does not end');
  }
  return actions;
}

const movers = (actions: Action[]) => actions.flatMap((a) => (a.type === 'move' ? [a.unit] : []));

/** Two soldiers, tanks and a city a tank stands on. */
const busy = (): Board => {
  const b = aw1(
    ['H0 . . . C- . . . . . . . . . H1', '. . C- . . . . . . . . . C- . .', '. . . . . . . . . . . . . . .'],
    [['infantry', 0, 1, 0], ['mech', 0, 1, 1], ['tank', 0, 2, 1], ['apc', 0, 0, 1], ['tank', 0, 2, 2], ['infantry', 1, 13, 0], ['tank', 1, 12, 2]],
  );
  for (const u of b.s.units) if (u.type === 'tank') u.aiMode = 1;
  return b;
};

describe('AW1 memory: the phase queues', () => {
  it('evaluates a unit once per phase: a soldier with nothing to do waits for its next phase', () => {
    // The city is held by the computer's tank: the capture phase finds nothing, the tank leaves in a later phase.
    const b = aw1(['. C- . . . . . . . . . . H1'], [['infantry', 0, 0, 0], ['tank', 0, 1, 0], ['tank', 0, 2, 0], ['infantry', 1, 12, 0]]);
    unit(b, 2).aiMode = 1;
    unit(b, 3).aiMode = 1;
    const order = movers(playTurn(b));
    // Without the memory the soldier's capture phase ran again as soon as the city was free.
    expect(order.indexOf(1)).toBe(order.length - 1);
    expect(order.length).toBeGreaterThan(2);
  });

  it('carries its position and counters in each action', () => {
    const b = busy();
    const a = next(b);
    // 1 for the enemy, 1 for each unused army slot (CountEnemyProperties 0x0806871C).
    expect(a.memo).toMatchObject({ at: 1, turnStart: { enemyHoldings: 3 } });
    applyAction(b.s, b.rules, a);
    expect(b.s.players[0]!.gbaAiMemory).toMatchObject({ at: 1 });
    expect(next(b).memo!.turnStart).toBeUndefined();
  });

  it('plays the same turn when the state goes through JSON at each action', () => {
    const plain = busy();
    const saved = busy();
    for (let turn = 0; turn < 3 && plain.s.winnerTeam === null; turn++) {
      expect(playTurn(saved, () => (saved.s = JSON.parse(JSON.stringify(saved.s))))).toEqual(playTurn(plain));
      for (const b of [plain, saved]) if (b.s.winnerTeam === null) applyAction(b.s, b.rules, { type: 'endTurn' });
    }
  });

  it('returns no memory on the other games', () => {
    const b = board(['. . . . H1'], [['tank', 0, 0, 0]]);
    expect(gbaNextAction(b.s, b.rules, 'aw2').memo).toBeUndefined();
  });

  it('Eagle’s power restarts at the soldiers’ capture phase and keeps the claims (ShouldUsePowerAfterMoves 0x0806325C)', () => {
    const b = aw1(['H0 . . . . . . . . . . . . C- H1'], [['infantry', 0, 0, 0], ['tank', 0, 1, 0], ['infantry', 1, 14, 0]], {
      players: [{ army: 'greenEarth', ai: true, co: 'aw1:eagle' }, { army: 'blueMoon' }],
    });
    unit(b, 2).aiMode = 1;
    b.s.players[0]!.charge = 1_000_000;
    const actions: Action[] = [];
    let claimsAtPower: number[] = [];
    while (actions.at(-1)?.type !== 'power') {
      actions.push(next(b));
      applyAction(b.s, b.rules, actions.at(-1)!);
      claimsAtPower = b.s.players[0]!.gbaAiMemory!.foot ?? [];
      expect(actions.length).toBeLessThan(10);
    }
    expect(movers(actions)).toEqual([2, 1]);
    expect(actions.at(-1)!.memo!.at).toBe(1);
    expect(claimsAtPower.length).toBeGreaterThan(0);
    // The refreshed tank acts again; the claims made before the power still stand.
    expect(next(b)).toMatchObject({ type: 'move', unit: 2 });
    expect(b.s.players[0]!.gbaAiMemory!.foot).toEqual(claimsAtPower);
  });
});

describe('AW1 memory: transport requests (unit +9 bits 3-5)', () => {
  const far = ['H0 . . . . . . . . . . . . . . . . . . . . . . . C- . H1'];

  it('keeps a soldier’s request across turns and sends the empty APC to it', () => {
    const b = aw1(far, [['infantry', 0, 3, 0], ['apc', 0, 20, 0]]);
    playTurn(b);
    expect(unit(b, 1).aiRide).toBe(1);
    applyAction(b.s, b.rules, { type: 'endTurn' });
    expect(unit(b, 1).aiRide).toBe(1);
  });

  it('clears the request once the soldier finds a property within reach (DecideFootSoldierAction 0x08064C44)', () => {
    // Five tiles: beyond this turn's capture, within two turns' walk.
    const b = aw1(['H0 . . . . . . . C- . . . . H1'], [['infantry', 0, 3, 0]]);
    unit(b, 1).aiRide = 2;
    playTurn(b);
    expect(unit(b, 1).aiRide).toBeUndefined();
  });

  const dead = (ride: 1 | 2 | 3) => {
    const b = aw1(['. . . . . . . . . . . . . . . H1'], [['apc', 0, 0, 0]]);
    b.s.players[0]!.gbaDeadRides = [{ id: 9, slot: 2, x: 12, y: 0, ride }];
    return emptyTransport(newActor(newTurn(b.s, b.rules, 'aw1'), unit(b, 1), 9));
  };

  it('a dead unit’s slot with a request still draws an empty transport to its tile (FindFootSoldierPickupCell 0x08061A60)', () => {
    expect(dead(1)).toEqual({ dest: 6, then: { type: 'wait' } });
  });

  it('an APC leaves a dead slot’s T-Copter request alone', () => {
    expect(dead(2)).not.toMatchObject({ dest: 6 });
  });

  it('walks carried soldiers too, on their boarding tile', () => {
    const b = aw1(['. . . . . . . . . . . . . . . H1'], [['apc', 0, 0, 0], ['apc', 0, 12, 0], ['infantry', 0, 11, 0]]);
    applyAction(b.s, b.rules, { type: 'move', unit: 3, path: [[12, 0]], then: { type: 'load' } });
    const t = newTurn(b.s, b.rules, 'aw1');
    t.requests.set(3, 1);
    expect(emptyTransport(newActor(t, unit(b, 1), 9))).toMatchObject({ then: { type: 'wait' } });
  });

  it('marks no unit as served: the meeting tile is empty, so slot 0 is counted', () => {
    const b = aw1(['. . . . . . . . . . . . . . . H1'], [['apc', 0, 0, 0], ['infantry', 0, 12, 0]]);
    const t = newTurn(b.s, b.rules, 'aw1');
    t.requests.set(2, 1);
    emptyTransport(newActor(t, unit(b, 1), 9));
    expect([...t.claims.escort]).toEqual([]);
  });
});

describe('AW1 memory: what the turn’s start works out once', () => {
  const rows = ['H0 . . . . . . . . . . . . . H1', '. . . . . . C- C- . . . . . . .'];

  it('counts the properties within 3 Infantry steps of each tile, an ally’s excluded (BuildCaptureOpportunityMap 0x08068570)', () => {
    const b = aw1(rows, [['infantry', 0, 0, 0]]);
    const t = newTurn(b.s, b.rules, 'aw1');
    const plane = frontier(t, unit(b, 1));
    expect(plane[idx(b, 6, 0)]).toBe(2);
    expect(plane[idx(b, 3, 1)]).toBe(1);
  });

  it('keeps the list of the turn’s start when a property is captured on the way', () => {
    const b = aw1(rows, [['infantry', 0, 0, 0]]);
    applyAction(b.s, b.rules, next(b));
    b.s.tiles[idx(b, 6, 1)]!.owner = 0;
    b.s.tiles[idx(b, 7, 1)]!.owner = 1;
    const t = newTurn(b.s, b.rules, 'aw1');
    t.turnStart = b.s.players[0]!.gbaAiMemory!.turnStart!;
    expect(frontier(t, unit(b, 1))[idx(b, 6, 0)]).toBe(2);
    expect(enemyHoldings(t)).toBe(3);
  });

  it('an APC drops on the tile with the most properties in reach (TryUnloadTransport 0x08064960)', () => {
    const b = aw1(['. . . . . . . . . . . . . H1', '. . . . . . . . . . . . . .', '. . . . . . . . . . C- . . .', '. . . . . . . . . . C- . . .'], [['apc', 0, 4, 0], ['infantry', 0, 3, 0]]);
    applyAction(b.s, b.rules, { type: 'move', unit: 2, path: [[4, 0]], then: { type: 'load' } });
    const t = newTurn(b.s, b.rules, 'aw1');
    const o = unload(newActor(t, unit(b, 1), 10));
    const drop = o && typeof o === 'object' && o.then.type === 'unload' ? o.then.drops[0]! : null;
    expect(drop).not.toBeNull();
    // Both cities and the enemy HQ reach it.
    expect(frontier(t, unit(b, 1))[idx(b, drop!.x, drop!.y)]).toBe(3);
  });
});
