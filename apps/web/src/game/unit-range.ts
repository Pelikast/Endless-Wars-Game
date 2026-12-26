import { tileIndex, unitStats, type GameState, type Ruleset, type Unit } from '@awm/engine';
import { destinations, threatTiles, visibleUnitAt, type Moves, type View } from '@awm/ai';

/**
 * A unit's moves as the screen offers them: the range is cut by the units the army sees only, so a
 * dived Sub or a hidden Stealth does not give itself away, and walking into one traps the unit, as
 * in the games (their trap check, AW1 0x0802FAE8, is what meets it).
 */
export const moveRange = (s: GameState, rules: Ruleset, u: Unit, view: View): Moves =>
  destinations(s, rules, u, view, (x, y) => visibleUnitAt(s, view, x, y) !== undefined);

/**
 * A unit's fire range as the three games show it while B is held on it (Dual Strike: while the
 * stylus is), apart from its move range, which A shows alone (AW1 0x0802F61C, AW2 sub_0802E2D0,
 * Dual Strike MapCursor_ShowRange, the same code): a unit that fires from where it stands, its
 * range around its tile whatever its move; one that moves and fires, every tile it could hit from
 * its tile or from a tile it can reach where no unit stands (sub_0801FE68 spreads from those
 * only), its own tile left out. Null when it cannot fire: no weapon, or a main weapon out of ammo
 * and no machine gun, which needs none (Unit_CanAttackDirect, Unit_CanAttackIndirect).
 */
export function fireRange(s: GameState, rules: Ruleset, u: Unit, view: View): Set<number> | null {
  const st = unitStats(rules, u.type);
  if (st.maxRange === 0 || (!st.secondary && u.ammo <= 0)) return null;
  const start = tileIndex(s, u.x, u.y);
  const from = [start];
  if (st.minRange <= 1) {
    for (const i of moveRange(s, rules, u, view).reach.keys()) {
      if (i !== start && !visibleUnitAt(s, view, i % s.width, Math.floor(i / s.width), u.id)) from.push(i);
    }
  }
  const fire = threatTiles(s, rules, u, from);
  fire.delete(start);
  return fire;
}
