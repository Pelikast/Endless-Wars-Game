import { describe, expect, it } from 'vitest';
import { facesRight, headingOf, restingHeading } from '../src/render/heading.js';
import { pathPoint } from '../src/render/unit-walks.js';
import { impactDelay } from '../src/render/battle/timing.js';

describe('unit facing and walking', () => {
  it('turns round the units of the first and third players, as the games do', () => {
    expect([0, 1, 2, 3, 4].map(facesRight)).toEqual([true, false, true, false, false]);
    expect(restingHeading(0)).toBe('right');
    expect(restingHeading(1)).toBe('left');
  });

  it('takes the heading of each step', () => {
    expect(headingOf(-1, 0)).toBe('left');
    expect(headingOf(1, 0)).toBe('right');
    expect(headingOf(0, 1)).toBe('down');
    expect(headingOf(0, -1)).toBe('up');
  });

  it('follows the path tile by tile, with the heading of the step it is on', () => {
    const path: [number, number][] = [[2, 2], [3, 2], [3, 1]];
    expect(pathPoint(path, 0)).toEqual({ x: 2, y: 2, heading: 'right', done: false });
    expect(pathPoint(path, 35)).toEqual({ x: 2.5, y: 2, heading: 'right', done: false });
    expect(pathPoint(path, 105)).toEqual({ x: 3, y: 1.5, heading: 'up', done: false });
    expect(pathPoint(path, 1000)).toEqual({ x: 3, y: 1, heading: 'up', done: true });
  });
});

describe('battle screen: shot to hit', () => {
  it("waits as long as Dual Strike's HP drain profiles", () => {
    expect(impactDelay('tank', 1, false)).toBe(50);
    expect(impactDelay('infantry', 2, false)).toBe(50);
    expect(impactDelay('artillery', 3, false)).toBe(160);
    expect(impactDelay('mech', 1, true)).toBe(120);
    expect(impactDelay('sub', 1, true)).toBe(120);
  });
});
