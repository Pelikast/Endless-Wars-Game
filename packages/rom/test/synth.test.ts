import { describe, expect, it } from 'vitest';
import { finishRender, songLoop, type LoopingTrack } from '../src/synth.js';

const track = (ended: boolean, jump: { frame: number; to: number } | null, seen: [number, number][] = []): LoopingTrack => ({ ended, jumpedBack: jump, seen: new Map(seen) });

describe('songLoop', () => {
  it('waits while a track still plays without having jumped back', () => {
    expect(songLoop([track(false, { frame: 10, to: 4 }, [[4, 2]]), track(false, null)])).toBeNull();
  });

  it('has no loop when every track ended without jumping back', () => {
    expect(songLoop([track(true, null), track(true, null)])).toBeNull();
  });

  it('runs from where the latest jump lands to the frame of that jump', () => {
    const tracks = [track(false, { frame: 10, to: 4 }, [[4, 2]]), track(true, null), track(false, { frame: 12, to: 8 }, [[8, 3]]), track(false, { frame: 12, to: 9 }, [[9, 5]])];
    // Ties keep the first track with the latest jump.
    expect(songLoop(tracks)).toEqual({ start: 3, end: 12 });
  });
});

describe('finishRender', () => {
  it('scales a loud render down to a 0.95 peak and gives the loop in seconds', () => {
    const left = new Float32Array([0.5, -1.9, 0, 9]);
    const right = new Float32Array([0.1, 0.2, 0.3, 9]);
    const song = finishRender(left, right, 3, 8000, { start: 30, end: 90 }, 60);
    expect(song.left.length).toBe(3);
    expect(Math.max(...song.left.map(Math.abs))).toBeCloseTo(0.95);
    expect(song.loop).toEqual({ start: 0.5, end: 1.5 });
  });
});
