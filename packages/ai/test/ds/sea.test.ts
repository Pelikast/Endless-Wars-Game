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

  it('a loaded Lander tries every shore group, not only the first one (AiSeaTransport_ScoreUnloadTiles)', () => {
    // The home shore (x 1) comes first and fails the tank's test (no enemy there); the island's (x 10) passes.
    const b = board(['. s ~ ~ ~ ~ ~ ~ ~ ~ s .', '. . ~ ~ ~ ~ ~ ~ ~ ~ s .'], [['lander', 0, 3, 0], ['tank', 0, 3, 0], ['infantry', 1, 11, 1]]);
    const [boat, tank] = b.s.units as [NonNullable<(typeof b.s.units)[0]>, NonNullable<(typeof b.s.units)[0]>];
    boat.cargo = [tank.id];
    tank.carriedBy = boat.id;
    const o = actSeaTransport(b.actor(boat.id));
    expect(o && o !== 'stay' ? o.dest % b.s.width : -1).toBeGreaterThan(3);
  });

  it('an empty Lander sails to meet a unit waiting for a boat', () => {
    const b = board(['. . . . ~ ~ ~ ~ ~', '. . . s ~ ~ ~ ~ P0'], [['lander', 0, 8, 0], ['tank', 0, 2, 1]]);
    b.t.wishes.set(b.s.units[1]!.id, 2);
    const o = actSeaTransport(b.actor(b.s.units[0]!.id));
    expect(o).toMatchObject({ then: { type: 'wait' } });
    expect(o && o !== 'stay' ? o.dest % b.s.width : 99).toBeLessThan(8);
  });
});
