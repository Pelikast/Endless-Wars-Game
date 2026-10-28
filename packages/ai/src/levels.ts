import { type GameState } from '@awm/engine';

/** The difficulty levels and the state-seeded generator behind the lower levels' mistakes. */

export const AI_LEVELS = ['easy', 'normal', 'hard', 'extreme', 'impossible'] as const;
export type AiLevel = (typeof AI_LEVELS)[number];

/**
 * What changes from one level to the next. The lower levels make mistakes
 * on purpose; the upper ones search: they try their best few moves to the
 * end of the turn and keep the one that leaves the best position.
 */
export interface Level {
  /** Random spread added to every score (funds-like points). */
  noise: number;
  /** Chance that a unit plays any of its options at random. */
  blunder: number;
  /** How much the unit cares about the fire it walks into (1: fully). */
  danger: number;
  /** Whether it subtracts the counterattack from an attack's value. */
  counter: boolean;
  powers: 'never' | 'super' | 'search';
  builds: 'random' | 'basic' | 'counter';
  /** Chance to deploy on each free factory. */
  spend: number;
  /** Candidate moves played out through the opponent's next turn (0: no search). */
  search: number;
  /** Simulations per candidate, averaged (each draws its own luck). */
  samples: number;
  /** Chance to play the second-best candidate instead of the best. */
  slip: number;
  /** Buys what the funds allow per free factory (else the best value per G). */
  budget: boolean;
  /** Fears danger less when its army outweighs the enemy it sees. */
  bold: boolean;
  /** Danger shared with nearby own fighters: the weight is divided by 1 + group x their number (an army advances together). */
  group: number;
}

/** Exported for the tuning arena (scripts/arena.test.ts). */
export const LEVELS: Record<AiLevel, Level> = {
  easy: { noise: 4000, blunder: 0.35, danger: 0, counter: false, powers: 'never', builds: 'random', spend: 0.5, search: 0, samples: 1, slip: 0, budget: false, bold: false, group: 0 },
  normal: { noise: 1500, blunder: 0.12, danger: 0.4, counter: true, powers: 'super', builds: 'basic', spend: 0.8, search: 0, samples: 1, slip: 0, budget: true, bold: true, group: 0 },
  hard: { noise: 300, blunder: 0.02, danger: 1, counter: true, powers: 'super', builds: 'counter', spend: 1, search: 0, samples: 1, slip: 0, budget: true, bold: true, group: 0.3 },
  extreme: { noise: 0, blunder: 0, danger: 1, counter: true, powers: 'search', builds: 'counter', spend: 1, search: 3, samples: 1, slip: 0, budget: true, bold: true, group: 0.3 },
  impossible: { noise: 0, blunder: 0, danger: 1, counter: true, powers: 'search', builds: 'counter', spend: 1, search: 10, samples: 1, slip: 0, budget: true, bold: true, group: 0.3 },
};

/** The plain greedy player used inside searches. */
export const GREEDY: Level = { ...LEVELS.hard, noise: 0, blunder: 0, search: 0 };

/**
 * Deterministic random numbers for the AI's own mistakes, seeded from the
 * board (never drawn from the game's luck generator, so it changes no roll).
 */
export function aiRandom(s: GameState): () => number {
  let done = 0;
  for (const u of s.units) if (u.done) done++;
  let h = (s.rng[0] ^ Math.imul(s.day, 0x9e3779b1) ^ Math.imul(s.current + 1, 0x85ebca6b) ^ Math.imul(done + 7, 0xc2b2ae35)) >>> 0;
  return () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
