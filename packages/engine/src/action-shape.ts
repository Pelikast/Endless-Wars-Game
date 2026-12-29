import { fail } from './errors.js';
import type { Action, Then } from './game.js';

/**
 * The shape of an action before the rules read it. Actions come from the network too (online battles,
 * ranked replays), where the types promise nothing: a coordinate sent as "6" passes every arithmetic
 * check and leaves a unit that no strict comparison finds again, so nobody could attack it.
 */

const allInts = (...values: unknown[]): boolean => values.every(Number.isInteger);

function thenFits(then: Then): boolean {
  switch (then.type) {
    case 'attack':
    case 'repair':
    case 'launch':
      return allInts(then.x, then.y);
    case 'unload':
      return Array.isArray(then.drops) && then.drops.every((d) => !!d && allInts(d.unit, d.x, d.y));
    default:
      return true;
  }
}

/** Refuses an action whose numbers are not whole numbers, or whose lists are not lists. */
export function requireShape(a: Action): void {
  let fits = true;
  if (a.type === 'move') {
    const walked = Array.isArray(a.path) && a.path.every((p) => Array.isArray(p) && p.length === 2 && allInts(...p));
    fits = Number.isInteger(a.unit) && walked && !!a.then && thenFits(a.then);
  } else if (a.type === 'build') fits = allInts(a.x, a.y);
  else if (a.type === 'power') fits = a.which === 'power' || a.which === 'superPower';
  if (!fits) fail('malformed action');
}
