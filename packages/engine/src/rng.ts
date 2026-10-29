/**
 * Deterministic 32-bit RNG (sfc32). The whole state is four integers, kept in
 * the game state so that a replay (seed + actions) always gives the same game.
 * The cartridges' own RNG is not reproduced: luck rolls are the same
 * distribution (uniform modulo), not the same sequence.
 */
export type RngState = [number, number, number, number];

const START: readonly number[] = [0x9e3779b9, 0x243f6a88, 0xb7e15162];

export function seedRng(seed: number): RngState {
  const s: RngState = [START[0]!, START[1]!, START[2]!, seed >>> 0];
  for (let i = 0; i < 12; i++) nextU32(s);
  return s;
}

/** The inverse of `b ^ (b >>> 9)`. */
function unshiftRight9(v: number): number {
  let b = v;
  for (let i = 0; i < 4; i++) b = (v ^ (b >>> 9)) >>> 0;
  return b;
}

/** Multiplicative inverse of 9 modulo 2^32 (b = 9c in nextU32). */
const INV9 = 0x38e38e39;

/**
 * The seed a generator state was started from, found by running sfc32
 * backwards to the state seedRng starts with; null when `limit` steps do not
 * get there (a state not made by seedRng). The computer player seeds its own
 * draws with it: unlike the state, it does not change while a turn is played.
 */
export function rngSeed(state: RngState, limit = 1 << 18): number | null {
  let [a, b, c, d] = state.map((w) => w >>> 0) as RngState;
  for (let i = 0; i < limit; i++) {
    const t = c;
    c = Math.imul(b, INV9) >>> 0;
    b = unshiftRight9(a);
    d = (d - 1) >>> 0;
    const sum = (t - ((c << 21) | (c >>> 11))) >>> 0;
    a = (sum - b - d) >>> 0;
    if (a === START[0] && b === START[1] && c === START[2]) return d;
  }
  return null;
}

/** Advances `s` in place and returns an unsigned 32-bit integer. */
function nextU32(s: RngState): number {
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
