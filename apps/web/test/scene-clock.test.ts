import { describe, expect, it } from 'vitest';
import { SceneClock } from '../src/render/scene-clock.js';

describe('scene clock', () => {
  it('steps whole 60 Hz frames from elapsed time, carrying the rest, and stops at the last frame', () => {
    const clock = new SceneClock(3);
    const seen: number[] = [];
    expect(clock.atStart).toBe(true);
    expect(clock.advance(10, (f) => seen.push(f))).toBe(false);
    expect(clock.atStart).toBe(false);
    expect(clock.advance(10, (f) => seen.push(f))).toBe(true);
    expect(clock.frame).toBe(1);
    // The last frame is stepped into (its callback runs), but the scene is over: nothing to draw.
    expect(clock.advance(1000, (f) => seen.push(f))).toBe(false);
    expect(seen).toEqual([1, 2, 3]);
    expect(clock.done).toBe(true);
    expect(clock.advance(1000, (f) => seen.push(f))).toBe(false);
    expect(seen).toEqual([1, 2, 3]);
  });
});
