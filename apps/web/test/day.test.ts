import { describe, expect, it } from 'vitest';
import { dayAt, dayDigits, dayFrames, daySpots } from '../src/render/day/timeline.js';

describe('day banner timeline (Dual Strike)', () => {
  it('splits the day into digits without leading zeros', () => {
    expect(dayDigits(1)).toEqual([1]);
    expect(dayDigits(10)).toEqual([1, 0]);
    expect(dayDigits(123)).toEqual([1, 2, 3]);
  });

  it('places the US "DAY" and the digits on one centred line at y 80', () => {
    // 104 pixels of word and 2 digits of 28: 160 wide, from x 48.
    expect(daySpots(undefined, [1, 2])).toEqual([
      { sprite: 0, x: 48, y: 80 },
      { sprite: 1, x: 80, y: 80 },
      { sprite: 2, x: 112, y: 80 },
      { sprite: 4, x: 152, y: 80 },
      { sprite: 5, x: 180, y: 80 },
    ]);
  });

  it("centres a European word on a line of its own at y 62, the digits below at y 98", () => {
    // A 6-letter word (192 wide, from x 32), then day 7 (one digit of 28, from x 114): its sprite follows the word's.
    const spots = daySpots(6, [7]);
    expect(spots.map((s) => s.sprite)).toEqual([0, 1, 2, 3, 4, 5, 13]);
    expect(spots.slice(0, 6).map((s) => [s.x, s.y])).toEqual([[32, 62], [64, 62], [96, 62], [128, 62], [160, 62], [192, 62]]);
    expect(spots[6]).toEqual({ sprite: 13, x: 114, y: 98 });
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
