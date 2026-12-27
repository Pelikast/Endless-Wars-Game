import { isGbaBase, type Action, type GameState, type Ruleset } from '@awm/engine';
import { crossingOrder, crossingPlayer } from './crossing/player.js';
import { dsNextAction } from './ds/turn.js';
import { gbaNextAction } from './gba/turn.js';
import { AI_REVISION, levelFor, type AiLevel, type Level } from './levels.js';
import { scriptedAction } from './scripted.js';
import { searchAction, type Policy } from './search.js';

/**
 * The computer player: Normal is the original AI of the map's game, ported
 * from its decompilation: AW1's and AW2's (gba/) on their rules, Dual
 * Strike's (ds/) elsewhere (from AI revision 1; revision 0 plays Dual
 * Strike's everywhere). The other levels are that player under a level's
 * options (levels.ts, level-options.ts), and the upper three look ahead
 * (search.ts).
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

/** The engine a level plays on the rules: the GBA AI on AW1 and AW2 rules when the level says so, else Dual Strike's under its behaviour. */
function playerOf(l: Level): Policy {
  const player: Policy = (s, rules, game) => {
    const options = game === undefined ? l.options : { ...l.options, game };
    const base = rules.base;
    if (l.gba && isGbaBase(base)) return gbaNextAction(s, rules, base, options);
    return dsNextAction(s, rules, l.behaviour, options);
  };
  return l.options.crossing ? crossingPlayer(player) : player;
}

/**
 * The next action for the player whose turn it is: a power, a unit's move,
 * a deployment, and finally End turn (or the orders of a scripted turn,
 * `scriptedAction`). Call it again after applying each one.
 */
export function nextAiAction(s: GameState, rules: Ruleset, level: AiLevel = 'hard'): Action {
  // A turn the mission's script plays is played as written, at every level.
  const scripted = scriptedAction(s, rules);
  if (scripted) return scripted;
  const revision = s.aiRevision ?? AI_REVISION;
  const l = levelFor(level, revision);
  if (l.search) {
    const order = l.options.crossing ? crossingOrder(s, rules) : null;
    return order ?? searchAction(s, rules, l.search, playerOf(l), playerOf(levelFor('normal', revision)));
  }
  return playerOf(l)(s, rules);
}
