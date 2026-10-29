import { describe, expect, it } from 'vitest';
import { fillMoves, fillOverTurns, neighbours, ringAround } from '../../src/ds/range.js';
import { board, idx } from './setup.js';

describe('Dual Strike AI move floods', () => {
  const b = board(['. F M . .', '. . . . .'], [['infantry', 0, 0, 0], ['infantry', 1, 4, 1]]);
  const inf = b.s.units[0]!;

  it('counts the cost of each tile, enemies blocking only when asked', () => {
    const free = fillMoves(b.t, inf, idx(b, 0, 0), 110, false);
    expect([free[idx(b, 1, 0)], free[idx(b, 2, 0)], free[idx(b, 4, 1)]]).toEqual([1, 3, 5]);
    const blocked = fillMoves(b.t, inf, idx(b, 0, 0), 110, true);
    expect(blocked[idx(b, 4, 1)]).toBe(-1);
    expect(fillMoves(b.t, inf, idx(b, 0, 0), 2, false)[idx(b, 2, 0)]).toBe(-1);
  });

  it('loses the movement left at the end of a turn', () => {
    const map = fillOverTurns(b.t, inf, 2, 110);
    // With 2 points a turn: the wood (1), then the mountain (2) waits for the second turn.
    expect([map.turns[idx(b, 1, 0)], map.turns[idx(b, 2, 0)], map.cost[idx(b, 2, 0)]]).toEqual([1, 2, 4]);
  });

  it('lists neighbours up, left, right, down and the ring around a reach', () => {
    expect(neighbours(b.t, idx(b, 1, 1))).toEqual([idx(b, 1, 0), idx(b, 0, 1), idx(b, 2, 1)]);
    expect([...ringAround(b.t, [idx(b, 0, 0)])].sort((x, y) => x - y)).toEqual([idx(b, 1, 0), idx(b, 0, 1)]);
  });
});
