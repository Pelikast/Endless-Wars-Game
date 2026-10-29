import { describe, expect, it } from 'vitest';
import { animationCell, captureFrames } from '../src/render/capture/timeline.js';

describe('capture timeline (Dual Strike)', () => {
  it('jumps three times, counts on the last jump, then lingers when the property holds', () => {
    const f = captureFrames({ from: 0, to: 10, max: 20 });
    // Settling 9, three jumps of 23 frames (the count of 10 fits in the last), settling 8, lingering 20.
    expect(f.length).toBe(9 + 3 * 23 + 8 + 20);
    expect(f.flatMap((x, i) => x.sounds.map((s) => `${i}:${s}`))).toEqual(['9:jump', '32:jump', '55:jump', '56:count']);
    expect(f[55]!.points).toBe(0);
    expect(f[57]!.points).toBe(1);
    expect(f[66]!.points).toBe(10);
    expect(f.at(-1)!.points).toBe(10);
    // The landing shakes 1 pixel on odd frames, after the 13 of the jump.
    expect(f.slice(9, 32).map((x) => x.shake).join('')).toBe('0'.repeat(15) + '10101010');
    expect(f.some((x) => x.taken || x.banner !== null)).toBe(false);
  });

  it('springs the property back in its new colours with the banner once taken', () => {
    const f = captureFrames({ from: 10, to: 20, max: 20 });
    const first = f.findIndex((x) => x.taken);
    expect(f[first]!.sounds).toEqual(['taken']);
    expect(f[first - 1]!.points).toBe(20);
    expect(f.slice(first, first + 3).map((x) => x.points)).toEqual([17, 16, 15]);
    expect(f.at(-1)).toMatchObject({ points: 0, animation: 3, taken: true, banner: 1 });
    expect(f.length - first).toBe(41);
    expect(f[first + 10]!.banner).toBe(null);
    expect(f[first + 16]!.banner).toBeCloseTo(0.25, 1);
  });

  it('counts past a longer jump when many points are taken', () => {
    const f = captureFrames({ from: 0, to: 20, max: 20 });
    expect(f.filter((x) => x.sounds.includes('count')).length).toBe(1);
    expect(f.length).toBe(9 + 3 * 23 + 8 + 41);
  });

  it('holds the last step of an animation', () => {
    const jump: [number, number][] = [[2, 1], [1, 2], [1, 3]];
    expect([0, 1, 2, 3, 4, 9].map((i) => animationCell(jump, i))).toEqual([1, 1, 2, 3, 3, 3]);
  });
});
