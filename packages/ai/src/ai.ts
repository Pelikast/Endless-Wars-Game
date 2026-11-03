import { type Action, type GameState, type Ruleset } from '@awm/engine';
import { dsNextAction } from './ds/turn.js';
import { gbaNextAction } from './gba/turn.js';
import { AI_REVISION, LEVELS, type AiLevel } from './levels.js';
import { searchAction } from './search.js';

/**
 * The computer player: Dual Strike's own AI (ds/), ported from its
 * decompilation; at Normal on AW1 and AW2 maps, the AI of those games (gba/,
 * from AI revision 1). Each Dual Strike level picks the behaviour Dual Strike
 * lets the player choose for the computer (levels.ts); Easy also leaves out
 * a few of its steps, and the upper two look ahead (search.ts).
 *
 * It plays fair: it only knows what its team sees in fog. It is
 * deterministic: its draws come from generators seeded by the game, never
 * from the game's own luck, so the same state always gets the same answer at
 * a given level. Ranked games rely on this: the server replays them and
 * requires every computer move to be exactly this one
 * (packages/online/src/validate.ts), so any change to the scores, to the
 * order options are generated or compared in, or to the draws changes which
 * games verify.
 */

export { AI_LEVELS, AI_REVISION } from './levels.js';
export type { AiLevel } from './levels.js';

/**
 * The next action for the player whose turn it is: a power, a unit's move,
 * a deployment, and finally End turn. Call it again after applying each one.
 */
export function nextAiAction(s: GameState, rules: Ruleset, level: AiLevel = 'hard'): Action {
  const l = LEVELS[level];
  if (l.search) return searchAction(s, rules, l.behaviour, l.search);
  const base = rules.base;
  if (l.gba && (s.aiRevision ?? AI_REVISION) >= 1 && (base === 'aw1' || base === 'aw2')) return gbaNextAction(s, rules, base);
  return dsNextAction(s, rules, l.behaviour, l.options);
}
