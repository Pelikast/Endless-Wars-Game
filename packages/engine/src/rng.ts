/**
 * Deterministic 32-bit RNG (sfc32). The whole state is four integers, kept in
 * the game state so that a replay (seed + actions) always gives the same game.
 * The cartridges' own RNG is not reproduced: luck rolls are the same
 * distribution (uniform modulo), not the same sequence.
 */
export type RngState = [number, number, number, number];

export function seedRng(seed: number): RngState {
  const s: RngState = [0x9e3779b9, 0x243f6a88, 0xb7e15162, seed >>> 0];
  for (let i = 0; i < 12; i++) nextU32(s);
  return s;
}

/** Advances `s` in place and returns an unsigned 32-bit integer. */
export function nextU32(s: RngState): number {
  let [a, b, c, d] = s;
  a >>>= 0;
  b >>>= 0;
  c >>>= 0;
  d >>>= 0;
  const t = (((a + b) >>> 0) + d) >>> 0;
  d = (d + 1) >>> 0;
  a = b ^ (b >>> 9);
  b = (c + (c << 3)) >>> 0;
  c = ((c << 21) | (c >>> 11)) >>> 0;
  c = (c + t) >>> 0;
  s[0] = a >>> 0;
  s[1] = b;
  s[2] = c;
  s[3] = d;
  return t;
}

/** Uniform roll in [0, n) the way the games do it: random % n. n must be >= 1. */
export function rollMod(s: RngState, n: number): number {
  return nextU32(s) % n;
}
