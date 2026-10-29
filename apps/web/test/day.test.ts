import { describe, expect, it } from 'vitest';
import { dayAt, dayDigits, dayFrames } from '../src/render/day/timeline.js';

describe('day banner timeline (Dual Strike)', () => {
  it('splits the day into digits without leading zeros', () => {
    expect(dayDigits(1)).toEqual([1]);
    expect(dayDigits(10)).toEqual([1, 0]);
    expect(dayDigits(123)).toEqual([1, 2, 3]);
  });

  it('opens, holds 32 frames and closes, each phase 6 frames per sprite plus 16', () => {
    // "DAY" and one digit: 4 sprites.
    expect(dayFrames(4)).toBe(2 * (4 * 6 + 16) + 32);
    expect(dayAt(4, dayFrames(4) - 1)).not.toBeNull();
    expect(dayAt(4, dayFrames(4))).toBeNull();
  });

  it('slides the disc in from the bottom right while it fades in to 12/16, sprites unfolding in turn', () => {
    const first = dayAt(4, 0)!;
    expect(first.alpha).toBeGreaterThan(0);
    expect(first.alpha).toBeLessThan(0.2);
    expect(first.scroll[0]).toBeLessThan(-100);
    expect(first.sprites.map((s) => s !== null)).toEqual([true, false, false, false]);
    const open = dayAt(4, 39)!;
    expect(open).toEqual({ alpha: 0.75, scroll: [0, 32], sprites: [[1, 1], [1, 1], [1, 1], [1, 1]] });
    // A sprite starts as a thin strip twice as tall.
    const [sx, sy] = dayAt(4, 6)!.sprites[1]!;
    expect(sx).toBeLessThan(0.1);
    expect(sy).toBeGreaterThan(1.9);
  });

  it('folds the sprites away last first as the disc slides off to the top left', () => {
    const start = 40 + 32;
    const f = dayAt(4, start + 6)!;
    expect(f.sprites[3]![0]).toBeLessThan(1);
    expect(f.sprites[0]).toEqual([1, 1]);
    const end = dayAt(4, dayFrames(4) - 1)!;
    expect(end.alpha).toBe(0);
    expect(end.scroll).toEqual([128, 128]);
    expect(end.sprites.every((s) => s === null)).toBe(true);
  });
});
