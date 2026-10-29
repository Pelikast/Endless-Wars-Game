import { describe, expect, it } from 'vitest';
import { DsRng, mix, signedMod } from '../../src/ds/random.js';

/** Rng_Next written out in 64-bit integers: f = 4s + 2 and f(f + 1) kept on 32 bits, then >> 2. */
function reference(s: bigint): bigint {
  const f = (4n * s + 2n) & 0xffffffffn;
  return ((f * (f + 1n)) & 0xffffffffn) >> 2n;
}

describe("Dual Strike's generator", () => {
  it('follows Rng_Next', () => {
    const rng = new DsRng(0);
    expect([rng.next(), rng.next(), rng.next()]).toEqual([1, 10, 451]);
    let s = 0xdeadbeefn;
    const big = new DsRng(0xdeadbeef);
    for (let i = 0; i < 1000; i++) {
      s = reference(s);
      expect(big.next()).toBe(Number(s));
    }
  });

  it('keeps the signed remainder of the DS divider, which its values never reach', () => {
    expect(signedMod(0xffffffff, 100)).toBe(-1);
    expect(signedMod(0x80000000, 100)).toBe(-48);
    expect(signedMod(1234, 100)).toBe(34);
    // Rng_Next ends with >> 2 on 32 bits: never 2^30 or more, so every roll is 0-99, about evenly.
    const rng = new DsRng(0xffffffff);
    const rolls = Array.from({ length: 4000 }, () => {
      const r = rng.roll();
      expect(rng.state).toBeLessThan(2 ** 30);
      return r;
    });
    expect(Math.max(...rolls)).toBe(99);
    expect(rolls.filter((r) => r < 50).length).toBeGreaterThan(1800);
    expect(rolls.filter((r) => r < 50).length).toBeLessThan(2200);
  });

  it('draws Rng_Range(0, 100) through Rng_NextMixed', () => {
    const rng = new DsRng(mix(9));
    const values = Array.from({ length: 2000 }, () => rng.range(0, 100));
    expect(Math.min(...values)).toBe(0);
    expect(Math.max(...values)).toBe(100);
    // NextMixed keeps the folded value as the state.
    const a = new DsRng(5);
    const v = a.next();
    a.state = 5;
    a.range(0, 100);
    expect(a.state).toBe((v + ((v & 2) >>> 1)) >>> 0);
  });
});
