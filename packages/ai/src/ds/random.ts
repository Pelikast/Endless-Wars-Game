import { playerAt, rngSeed, type GameState } from '@awm/engine';

/**
 * Dual Strike's generator (rng/rng_next.c) and where the computer player
 * draws from it.
 *
 * The original reseeds once a turn with the frame counter (AiTurn_Start) and
 * then draws from one global stream: the profile's roll, one roll per unit
 * taken from a queue (AiTurn_RunQueue), the luck inside every attack estimate
 * (AiAttack_Score), the builds. Endless Wars must give the same answer to the
 * same state (ranked games are replayed on the server) and asks for one
 * action at a time with no memory, replaying the turn's phases from the
 * start. So the draws are split into streams that a replay finds again:
 *
 * - the turn's seed mixes the game's seed (the engine's generator run
 *   backwards to its start, so it does not move when a unit's attack draws
 *   luck), the day, the player and the half of a tag turn: a new game varies
 *   as the original does, the same game plays the same moves, and the AI
 *   never advances the game's generator;
 * - the turn stream gives the profile's roll and the stale roll the first
 *   power check reads;
 * - each unit taken by a phase gets its own stream from the turn's seed, the
 *   phase and its id: its roll, then the luck of its estimates, in the
 *   original's order;
 * - each purchase gets a stream from the number of units the player built so
 *   far; a unit's standing order and its "roams far" flag come from a stream
 *   of the game's seed and its id, so they stay the same for its whole life.
 */

/** Dual Strike's generator: `f = 4s + 2; s = f(f + 1) >> 2` on 32 bits (Rng_Next). */
export class DsRng {
  constructor(public state: number) {
    this.state = state >>> 0;
  }

  /** Rng_Next: the new state, unsigned. */
  next(): number {
    const f = (this.state * 4 + 2) >>> 0;
    this.state = Math.imul(f, f + 1) >>> 2;
    return this.state;
  }

  /**
   * `(u8)HwMod32((s32)Rng_Next(), 100)` (gAiTurnState->roll). The divider
   * works signed, but the `>> 2` of Rng_Next (MUL then LSR #2 at 0x02004484
   * in the ROM) keeps every value under 2^30: the remainder is never
   * negative, so the roll is a plain 0-99.
   */
  roll(): number {
    return signedMod(this.next(), 100) & 0xff;
  }

  /** Rng_Range(min, max) over Rng_NextMixed (bit 1 folded into bit 0, kept as the state). */
  range(min: number, max: number): number {
    let v = this.next();
    v = (v + ((v & 2) >>> 1)) >>> 0;
    this.state = v;
    return min + signedMod(v, max - min + 1);
  }

  /** `(u32)Rng_Next() % n` (AiBuild_RollOrder: no sign quirk). */
  below(n: number): number {
    return this.next() % n;
  }
}

/** HwMod32: the DS divider's signed remainder (truncated toward zero), the value read as s32. */
export const signedMod = (value: number, divisor: number): number => ((value | 0) % divisor) | 0;

/** A 32-bit mix of a few integers (murmur3's finaliser after each key). */
export function mix(...keys: number[]): number {
  let h = 0x9e3779b9;
  for (const k of keys) {
    h = Math.imul(h ^ (k >>> 0), 0xcc9e2d51);
    h ^= h >>> 15;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
  }
  return h >>> 0;
}

/** The game's seed, or the generator's state itself for a state no seed made (still the same answer to the same state). */
export function gameSeed(s: GameState): number {
  return rngSeed(s.rng) ?? mix(...s.rng);
}

/** Salts that keep the streams apart. */
const TURN = 1;
const UNIT = 2;
const BUILD = 3;
const LIFE = 4;

/** AiTurn_Start's reseed: once per turn (and again for the back half of a tag turn). */
export function turnSeed(s: GameState, game: number): number {
  return mix(game, s.day, s.current, playerAt(s, s.current).tagHalf === 'back' ? 1 : 0);
}

/** The turn stream: the profile's roll first (AiProfile_Build). */
export const turnStream = (seed: number) => new DsRng(mix(seed, TURN));

/** A unit taken by a phase (`pass` tells apart the runs before and after a power that refreshes every unit). */
export const unitStream = (seed: number, phase: number, pass: number, unit: number) => new DsRng(mix(seed, UNIT, phase, pass, unit));

/** The `built`-th purchase of the player (AiTurn_RunEndActions). */
export const buildStream = (seed: number, built: number) => new DsRng(mix(seed, BUILD, built));

/** A unit's own draws, fixed for its life: the standing order, then its "roams far" roll. */
export const lifeStream = (game: number, unit: number) => new DsRng(mix(game, LIFE, unit));
