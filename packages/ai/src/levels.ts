import type { AiBehaviour } from './ds/context.js';
import type { LevelOptions } from './level-options.js';
import type { Search } from './search.js';

/**
 * The computer player's revision, recorded when a ranked game starts so the
 * server replays it with the AI it was played against (GameState.aiRevision):
 * 0 is Dual Strike's player at every level (session 44); 1 (sessions 54-57)
 * plays each map's own game: the port of the GBA AI (gba/) on AW1 and AW2
 * rules, Dual Strike's elsewhere, with every level defined from that Normal.
 * A new revision keeps every older one reachable here.
 */
export const AI_REVISION = 1;

export const AI_LEVELS = ['easy', 'normal', 'hard', 'extreme', 'impossible'] as const;
export type AiLevel = (typeof AI_LEVELS)[number];

export interface Level {
  /** Player.aiBehaviour Dual Strike plays (ds/context.ts). */
  behaviour: AiBehaviour;
  /** The level's options (level-options.ts), read by both engines. */
  options: LevelOptions;
  /** The look-ahead (search.ts), none below Hard. */
  search: Search | null;
  /** AW1 and AW2 rules play the original GBA AI (gba/) instead of Dual Strike's. */
  gba?: boolean;
}

/**
 * Revision 0 (session 44): Dual Strike's player for the three games. Easy was
 * the careful Defense with some steps left out (the owner's complaint of
 * 02/11/2026: it plays careful and long), Hard and up Assault with a
 * look-ahead. Kept for the ranked games started with it.
 */
const REVISION_0: Record<AiLevel, Level> = {
  easy: { behaviour: 'defense', options: { noPowers: true, plainBuys: true, maxBuyCost: 9000 }, search: null },
  normal: { behaviour: 'general', options: {}, search: null },
  hard: { behaviour: 'assault', options: {}, search: { alternatives: [], others: 1 } },
  extreme: { behaviour: 'assault', options: {}, search: { alternatives: ['defense'], others: 2 } },
  impossible: { behaviour: 'assault', options: {}, search: { alternatives: ['general', 'defense', 'strike'], others: 4 } },
};

/**
 * Easy (revision 1): Normal of the same game making the mistakes that end a
 * game sooner (docs/research/gba-ai/design.md § 12), never more careful: no
 * danger maps, any trade, a stray target three times in ten, its idle units
 * come at the player, no powers, and only the cheapest purchases (Infantry,
 * Mech, Recon: the cap is what the arena measured as making Normal win; the
 * other handicaps alone did not).
 */
const EASY: LevelOptions = { noPowers: true, plainBuys: true, maxBuyCost: 4000, fearless: true, anyTrade: true, stray: 30, wake: 2, soldierWake: 99 };

/**
 * Hard (revision 1): on AW1 and AW2 rules the GBA AI without some of its
 * weaknesses (careful moves half the time at least, steady indirect fire, no
 * idle unit to lure), Dual Strike's Assault elsewhere; then a look-ahead
 * whose candidates include Dual Strike's Assault move, which is what beats
 * Normal (design.md § 12: trades in funds and repairs at half HP measured no
 * better and were dropped).
 */
const HARD: LevelOptions = { careful: 50, steadyFire: true, wake: 2, soldierWake: 2 };

/** Revision 1: Normal is the map's own game, the other levels are defined from it; the upper three add Dual Strike's moves to their search (no change on its own maps, where they are the level's own). */
const REVISION_1: Record<AiLevel, Level> = {
  easy: { behaviour: 'general', options: EASY, search: null, gba: true },
  normal: { behaviour: 'general', options: {}, search: null, gba: true },
  hard: { behaviour: 'assault', options: HARD, search: { alternatives: ['assault'], others: 1 }, gba: true },
  extreme: REVISION_0.extreme,
  impossible: REVISION_0.impossible,
};

/** The levels of the latest revision; exported for the tuning arena (scripts/arena.test.ts), which may change them. */
export const LEVELS = REVISION_1;

/** A level as a revision defines it (the latest for a state without one). */
export const levelFor = (level: AiLevel, revision: number = AI_REVISION): Level => (revision === 0 ? REVISION_0 : LEVELS)[level];
