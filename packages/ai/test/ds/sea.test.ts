import { describe, expect, it } from 'vitest';
import { actSeaTransport } from '../../src/ds/sea.js';
import { board, idx } from './setup.js';

describe('Dual Strike AI sea transports', () => {
  it('a loaded Lander lands its soldier on the shore near properties to take', () => {
    const b = board(['. . C- . ~ ~ ~', '. . . s ~ ~ P0'], [['lander', 0, 5, 1], ['infantry', 0, 5, 1]]);
    const [boat, inf] = b.s.units as [NonNullable<(typeof b.s.units)[0]>, NonNullable<(typeof b.s.units)[0]>];
    boat.cargo = [inf.id];
    inf.carriedBy = boat.id;
    const o = actSeaTransport(b.actor(boat.id));
    expect(o).toMatchObject({ dest: idx(b, 3, 1), then: { type: 'unload', drops: [{ unit: inf.id }] } });
  });

  it('an empty Lander sails to meet a unit waiting for a boat', () => {
    const b = board(['. . . . ~ ~ ~ ~ ~', '. . . s ~ ~ ~ ~ P0'], [['lander', 0, 8, 0], ['tank', 0, 2, 1]]);
    b.t.wishes.set(b.s.units[1]!.id, 2);
    const o = actSeaTransport(b.actor(b.s.units[0]!.id));
    expect(o).toMatchObject({ then: { type: 'wait' } });
    expect(o && o !== 'stay' ? o.dest % b.s.width : 99).toBeLessThan(8);
  });
});
