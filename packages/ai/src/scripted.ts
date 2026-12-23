import { actingVision, unitAt, walkPath, type Action, type GameState, type Ruleset, type ScriptedOrder } from '@awm/engine';
import { attackTargets } from './options.js';

/**
 * The turns a mission's script plays (`GameState.scriptedTurns`, AW1's first Field Training maps):
 * each order as the recording has it, then End. An order whose unit is gone, has acted or cannot walk
 * the recorded path is passed over: the script's presses would have done nothing there either.
 */

/** The action an order plays now, or null when it cannot be played. */
function orderAction(s: GameState, rules: Ruleset, o: ScriptedOrder): Action | null {
  const u = unitAt(s, o.x, o.y);
  if (!u || u.owner !== s.current || u.done) return null;
  const walk = walkPath(s, rules, u, o.path);
  const [x, y] = o.path.at(-1) ?? [u.x, u.y];
  const blocked = unitAt(s, x, y);
  if (!walk.ok || walk.trapped || (blocked && blocked.id !== u.id)) return null;
  if (o.fire) {
    // The first entry of the menu is Fire when an enemy is in reach; the target cursor starts on the first target.
    const team = s.players[s.current]?.team ?? s.current;
    const [target] = attackTargets(s, rules, u, x, y, o.path.length > 0, { team, vis: actingVision(s, rules, s.current) });
    if (target) return { type: 'move', unit: u.id, path: o.path, then: { type: 'attack', x: target[0], y: target[1] } };
  }
  return { type: 'move', unit: u.id, path: o.path, then: { type: 'wait' } };
}

/** The scripted action of the player whose turn it is (its next order, else End), or null on a turn the script does not play. */
export function scriptedAction(s: GameState, rules: Ruleset): Action | null {
  const turn = s.scriptedTurns?.find((t) => t.player === s.current && t.day === s.day);
  if (!turn) return null;
  for (const o of turn.orders) {
    const a = orderAction(s, rules, o);
    if (a) return a;
  }
  return { type: 'endTurn' };
}
