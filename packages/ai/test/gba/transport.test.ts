import { describe, expect, it } from 'vitest';
import { applyAction, type MapDef, type UnitTypeId } from '@awm/engine';
import { STAY } from '../../src/ds/context.js';
import { newActor, newTurn } from '../../src/gba/context.js';
import { askRide, board as boardRide } from '../../src/gba/ride.js';
import { emptyTransport, loadedTransport, unload } from '../../src/gba/transport.js';
import { apcRun } from '../../src/gba/service.js';
import { gbaNextAction } from '../../src/gba/turn.js';
import { board, idx } from './setup.js';

type Placed = [UnitTypeId, number, number, number];
const game = (rows: string[], units: Placed[], extra: Partial<MapDef> = {}) => board(rows, units, extra);
const actorOf = (b: ReturnType<typeof game>, id: number) => newActor(b.t, b.s.units.find((u) => u.id === id)!, 10);

describe('GBA AI rides (sub_0805BFDC, sub_0805FB70)', () => {
  const far = ['. . . . . . . . . . . . . . . . . . . . . . C- . H1'];

  it('asks for an APC when the goal is more than two turns away and the ride is shorter than 4 × walk / move', () => {
    const b = game(far, [['infantry', 0, 0, 0]]);
    const a = actorOf(b, 1);
    const plane = new Int16Array(b.s.width).map((_, i) => i);
    expect(askRide(a, 22, plane)).toBe(true);
    expect(b.t.requests.get(1)).toBe(1);
    // Within two turns' walk (2 × 3), nothing is asked.
    expect(askRide(actorOf(b, 1), 6, plane)).toBe(false);
  });

  it('boards the first empty own APC it can reach this turn (sub_0805FC1C, load = action 7)', () => {
    const b = game(far, [['infantry', 0, 0, 0], ['apc', 0, 2, 0]]);
    expect(boardRide(actorOf(b, 1))).toEqual({ dest: 2, then: { type: 'load' } });
  });

  it('boards a Lander only when waiting for one (request 3)', () => {
    const b = game(['. s ~ ~ H1'], [['infantry', 0, 0, 0], ['lander', 0, 1, 0]]);
    const a = actorOf(b, 1);
    expect(boardRide(a)).toBeNull();
    b.t.requests.set(1, 3);
    expect(boardRide(a)).toEqual({ dest: 1, then: { type: 'load' } });
  });
});

describe('GBA AI APCs and T-Copters (transport.md § 1)', () => {
  it('phase 10: an empty APC drives to a meeting tile in the reach of a soldier that asked for one (sub_0805A9AC)', () => {
    const b = game(['. . . . . . . . . . . . . . . H1'], [['apc', 0, 0, 0], ['infantry', 0, 12, 0]]);
    b.t.requests.set(2, 1);
    const o = emptyTransport(actorOf(b, 1));
    expect(o).toMatchObject({ then: { type: 'wait' } });
    // Toward the soldier: the meeting tile is the lowest APC flood value the soldier can walk to (x = 9), beyond this turn's move.
    expect((o as { dest: number }).dest).toBe(6);
  });

  it('phase 10: an APC answers APC requests only; a T-Copter answers every request (gUnknown_0816D9AC)', () => {
    const b = game(['. . . . . . . . . . . . . . . H1'], [['apc', 0, 0, 0], ['infantry', 0, 12, 0]]);
    b.t.requests.set(2, 2);
    expect(emptyTransport(actorOf(b, 1))).toBe(STAY);
  });

  it('phase 11: drops the cargo next to the property the team does not own, farthest in reach first (sub_0805DCD4)', () => {
    const b = game(['. . . . C- . . . . . . . H1'], [['apc', 0, 1, 0], ['infantry', 0, 0, 0]]);
    applyAction(b.s, b.rules, { type: 'move', unit: 2, path: [[1, 0]], then: { type: 'load' } });
    const t = newTurn(b.s, b.rules, 'aw2');
    const o = unload(newActor(t, b.s.units.find((u) => u.id === 1)!, 11));
    expect(o).toEqual({ dest: idx(b, 5, 0), then: { type: 'unload', drops: [{ unit: 2, x: 4, y: 0 }] } });
    expect(t.claims.foot[idx(b, 4, 0)]).toBe(1);
  });

  it('phase 12: a loaded APC with nothing to drop at drives toward the nearest property (sub_080598BC)', () => {
    const b = game(['. . . . . . . . . . . . C- . . . . . . H1'], [['apc', 0, 0, 0], ['infantry', 0, 1, 0]]);
    applyAction(b.s, b.rules, { type: 'move', unit: 2, path: [[0, 0]], then: { type: 'load' } });
    const t = newTurn(b.s, b.rules, 'aw2');
    const o = loadedTransport(newActor(t, b.s.units.find((u) => u.id === 1)!, 12));
    expect(o).toMatchObject({ then: { type: 'wait' } });
    expect(t.claims.foot[idx(b, 12, 0)]).toBe(1);
  });

  it('phase 16: an APC resupplies an adjacent unit low on fuel (sub_0805DA84)', () => {
    const b = game(['. . . . . . H1'], [['apc', 0, 0, 0], ['tank', 0, 3, 0]]);
    const tank = b.s.units.find((u) => u.id === 2)!;
    tank.fuel = 5;
    tank.aiService = 'supply';
    expect(apcRun(actorOf(b, 1))).toMatchObject({ then: { type: 'supply' } });
  });

  it('a soldier far from its goal boards the APC next to it during its phase-9 step (the whole turn)', () => {
    const rows = ['H0 . . . . . . . . . . . . . . . . . . . . C- . H1'];
    const b = game(rows, [['infantry', 0, 1, 0], ['apc', 0, 2, 0]], { units: [{ type: 'infantry', owner: 0, x: 1, y: 0 }, { type: 'apc', owner: 0, x: 2, y: 0 }] });
    expect(gbaNextAction(b.s, b.rules, 'aw2')).toMatchObject({ type: 'move', unit: 1, then: { type: 'load' } });
  });
});
