import type { GameId } from './ids.js';
import type { GameRules } from './rules.js';
import aw1 from '../data/aw1.json' with { type: 'json' };
import aw2 from '../data/aw2.json' with { type: 'json' };
import awds from '../data/awds.json' with { type: 'json' };

/** Rules data of the three games, generated from the ROMs by tools/extract. */
export const GAME_RULES: Record<GameId, GameRules> = {
  aw1: aw1 as unknown as GameRules,
  aw2: aw2 as unknown as GameRules,
  awds: awds as unknown as GameRules,
};
