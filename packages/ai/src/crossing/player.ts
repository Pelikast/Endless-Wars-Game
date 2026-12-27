import type { Action, GameState, Ruleset } from '@awm/engine';
import type { Policy } from '../search.js';
import { openOperation, isStranded, type Operation } from './operation.js';
import { cargoOrder, ferryOrder } from './orders.js';
import { crossingPurchase } from './purchase.js';

/**
 * A computer player that plans its crossings (the upper levels, level-options
 * `crossing`): on a map where the enemy is out of reach by land, the planner's
 * transports and stranded units move first, the player under it moves the
 * rest and buys, then the planner buys with the money left. On any other map
 * the player is left as it was.
 */

const unitOrder = (op: Operation): Action | null => ferryOrder(op) ?? cargoOrder(op);

/** The planner's order for a unit, if it has one this turn: taken as it is, the look-ahead compares no other move with it. */
export function crossingOrder(s: GameState, rules: Ruleset): Action | null {
  const op = openOperation(s, rules);
  return op ? unitOrder(op) : null;
}

/** The player under the planner boards transports for its own ends: a unit with work where it stands stays ashore. */
function keepAshore(op: Operation, a: Extract<Action, { type: 'move' }>): Action {
  if (a.then.type !== 'load') return a;
  const u = op.s.units.find((o) => o.id === a.unit);
  return u && isStranded(op, u) ? a : { type: 'move', unit: a.unit, path: [], then: { type: 'wait' } };
}

export function crossingPlayer(under: Policy): Policy {
  return (s, rules, game) => {
    const op = openOperation(s, rules);
    if (!op) return under(s, rules, game);
    const order = unitOrder(op);
    if (order) return order;
    const action = under(s, rules, game);
    if (action.type === 'move') return keepAshore(op, action);
    // The player's own purchases first: the crossing buys with what it leaves.
    if (action.type === 'endTurn' || action.type === 'swap') return crossingPurchase(op) ?? action;
    return action;
  };
}
