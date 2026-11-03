import type { AiBehaviour, DsOptions } from './ds/context.js';
import type { Search } from './search.js';

/**
 * The computer player's revision, recorded when a ranked game starts so the
 * server replays it with the AI it was played against (GameState.aiRevision):
 * 0 is Dual Strike's player at every level; 1 (session 54) plays the port of
 * the GBA AI (gba/) at Normal on AW1 and AW2 maps. A new revision keeps every
 * older one reachable here.
 */
export const AI_REVISION = 1;

/**
 * The difficulty levels, Dual Strike's computer player (ds/) under one
 * of its behaviours. Dual Strike has no levels: its behaviours are styles,
 * and the careful Defense even beats General a little between computers
 * (docs/PLAN.md, session 44, step 3). So Easy is Defense with some of Dual
 * Strike's steps left out, and from Hard up a look-ahead (search.ts) picks
 * among Dual Strike's own moves: which unit acts first is what makes the
 * difference.
 */

export const AI_LEVELS = ['easy', 'normal', 'hard', 'extreme', 'impossible'] as const;
export type AiLevel = (typeof AI_LEVELS)[number];

export interface Level {
  /** Player.aiBehaviour Dual Strike plays (ds/context.ts). */
  behaviour: AiBehaviour;
  /** Easy's handicaps (ds/context.ts); the searching levels have none. */
  options: DsOptions;
  /** The look-ahead (search.ts), none below Hard. */
  search: Search | null;
  /** From revision 1, AW1 and AW2 rules play the original GBA AI (gba/) instead: Normal is the map's own game. */
  gba?: boolean;
}

/** Exported for the tuning arena (scripts/arena.test.ts). */
export const LEVELS: Record<AiLevel, Level> = {
  // Never a power, only the soldiers' and the general purchase, nothing dearer than 9000 (a B-Copter).
  easy: { behaviour: 'defense', options: { noPowers: true, plainBuys: true, maxBuyCost: 9000 }, search: null },
  normal: { behaviour: 'general', options: {}, search: null, gba: true },
  hard: { behaviour: 'assault', options: {}, search: { alternatives: [], others: 1 } },
  extreme: { behaviour: 'assault', options: {}, search: { alternatives: ['defense'], others: 2 } },
  impossible: { behaviour: 'assault', options: {}, search: { alternatives: ['general', 'defense', 'strike'], others: 4 } },
};
