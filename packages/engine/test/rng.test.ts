import { describe, expect, it } from 'vitest';
import { rngSeed, rollMod, seedRng, type RngState } from '../src/index.js';

describe('generator', () => {
  it('finds the seed a state started from, however far it went', () => {
    for (const seed of [0, 1, 5, 123456, 0xffffffff]) {
      const s = seedRng(seed);
      for (let i = 0; i < 3000; i++) rollMod(s, 10);
      expect(rngSeed(s)).toBe(seed);
    }
  });

  it('gives up on a state no seed made', () => {
    const odd: RngState = [1, 2, 3, 4];
    expect(rngSeed(odd, 1000)).toBeNull();
  });
});
