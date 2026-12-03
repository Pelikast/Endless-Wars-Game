import type { Action } from '@awm/engine';

/**
 * Actions the engine refuses (`ActionError`): the line a person reads instead
 * of an order that vanishes, and what the computer plays instead of an action
 * it would compute again forever.
 */

/** The engine's refusal messages a person can meet, by the key of their sentence (`refused.<key>`). */
const REASONS: Readonly<Record<string, string>> = {
  'not enough funds': 'funds',
  'drop tile occupied': 'dropOccupied',
  'destination occupied': 'occupied',
  'tile occupied': 'occupied',
  'target out of range': 'range',
  'no enemy there': 'noEnemy',
  'unit already acted': 'acted',
  'path goes through an enemy': 'blocked',
  'transport full': 'full',
  'power not available': 'power',
  'tag power not available': 'power',
  'the game is over': 'over',
};

/** The text key of a refusal: a sentence per known reason, a general one otherwise. */
export function refusalKey(message: string): string {
  return `refused.${Object.hasOwn(REASONS, message) ? REASONS[message] : 'other'}`;
}

/**
 * The computer's stand-in for an action the engine refused. The computer is deterministic: from the
 * same position it computes the same refused action again, and its turn never ends. The unit it
 * meant to use waits where it stands instead (no move, so nothing it cannot see stops it); null
 * when that is not possible (another kind of action, or already a Wait in place): the turn ends.
 * Only played after a refusal, so a game where nothing is refused plays exactly as before.
 */
export function refusalFallback(refused: Action): Action | null {
  if (refused.type !== 'move' || (refused.path.length === 0 && refused.then.type === 'wait')) return null;
  return { type: 'move', unit: refused.unit, path: [], then: { type: 'wait' } };
}
