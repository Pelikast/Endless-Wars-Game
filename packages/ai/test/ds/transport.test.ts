import { describe, expect, it } from 'vitest';
import { actEmptyTransport, actLoadedTransport, claimCaptureTargets, unloadTransport } from '../../src/ds/transport.js';
import { board, idx } from './setup.js';

describe('Dual Strike AI land transports', () => {
  it('drops its soldier next to a property it can take this turn', () => {
    const b = board(['. . . . . . C-', '. . . . . . .'], [['apc', 0, 0, 0], ['infantry', 0, 0, 0]]);
    const apc = b.s.units[0]!;
    const inf = b.s.units[1]!;
    apc.cargo = [inf.id];
    inf.carriedBy = apc.id;
    const o = unloadTransport(b.actor(apc.id));
    expect(o).toMatchObject({ then: { type: 'unload', drops: [{ unit: inf.id, x: 6, y: 0 }] } });
  });

  it('carries its soldier toward a site out of reach', () => {
    const b = board(['. . . . . . . . . . . . . . . C-'], [['apc', 0, 0, 0], ['infantry', 0, 0, 0]]);
    const apc = b.s.units[0]!;
    const inf = b.s.units[1]!;
    apc.cargo = [inf.id];
    inf.carriedBy = apc.id;
    expect(actLoadedTransport(b.actor(apc.id))).toEqual({ dest: idx(b, 6, 0), then: { type: 'wait' } });
  });

  it('a soldier done capturing far from its next site asks for an APC, which comes', () => {
    const b = board(['C0 . . . . . . . . . . . . C-', '. . . . . . . . . . . . . .'], [['infantry', 0, 0, 0], ['apc', 0, 5, 1]]);
    b.s.units[0]!.done = true;
    claimCaptureTargets(b.t);
    expect(b.t.wishes.get(b.s.units[0]!.id)).toBe(1);
    const o = actEmptyTransport(b.actor(b.s.units[1]!.id));
    expect(o).toMatchObject({ then: { type: 'wait' } });
    expect(o && o !== 'stay' ? o.dest % b.s.width : -1).toBeLessThan(5);
  });
});
