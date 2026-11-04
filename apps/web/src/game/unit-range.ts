import { unitStats, type GameState, type Reach, type Ruleset, type Unit } from '@awm/engine';
import { destinations, threatTiles, type View } from '@awm/ai';

/** What a selected or inspected unit shows: the tiles it can reach, those it can end on, and its fire range (red). */
export interface UnitRange {
  reach: Map<number, Reach>;
  ends: Set<number>;
  threat: Set<number>;
}

/**
 * The games show a unit's move range on A (AW2 sub_0802E4B4, for anyone's unit) and its fire range
 * while B is held (sub_0802E2D0): a direct unit's reach and the ring around it, an indirect unit's
 * own fire range from where it stands (sub_080201E0, whatever its move range). A tap shows both: a
 * direct unit's ring stays red around its move tiles; an indirect unit's fire range shows over
 * them, since it lies inside its reach.
 */
export function unitRange(s: GameState, rules: Ruleset, u: Unit, view: View): UnitRange {
  const { reach, ends } = destinations(s, rules, u, view);
  const threat = threatTiles(s, rules, u, ends);
  if (unitStats(rules, u.type).minRange <= 1) for (const i of ends) threat.delete(i);
  return { reach, ends, threat };
}
