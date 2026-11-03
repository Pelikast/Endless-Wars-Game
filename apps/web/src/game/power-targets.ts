import type { GameState, PlayerIndex, Ruleset, Unit } from '@awm/engine';
import type { PowerTargets } from '@awm/rom';

/** Does a power's `affectsUnit` filter take this unit (sturmds `unit_highlight_*.c`)? */
export function takesUnit(targets: PowerTargets, rules: Ruleset, u: Unit, before: Unit | undefined): boolean {
  const stats = rules.units[u.type];
  if (!stats || u.carriedBy !== null) return false;
  switch (targets) {
    case 'all':
      return stats.unitClass !== 'all';
    case 'foot':
      return stats.unitClass === 'foot';
    case 'air':
      return stats.unitClass === 'plane' || stats.unitClass === 'copter';
    // GetUnitCombatClass: indirect units fire from afar; direct ones carry a weapon and fire next to their target.
    case 'indirect':
      return stats.maxRange > 1;
    case 'direct':
      return stats.maxRange <= 1 && !!(stats.primary || stats.secondary);
    // Eagle: the non-foot units that had acted, which his power lets move again.
    case 'nonFootWaited':
      return stats.unitClass !== 'foot' && !!before?.done;
  }
}

/**
 * Tiles where a power's effect plays, in the game's order: the player's own units its filter
 * takes (`PowerBonus_ApplyNextUnit`), then each enemy unit it hurt (`PowerDamage_HitNextEnemy`).
 * Carried units get none. `before` holds the units as they were before the power.
 */
export function powerTiles(
  before: ReadonlyMap<number, Unit>,
  s: GameState,
  rules: Ruleset,
  player: PlayerIndex,
  targets: PowerTargets | undefined,
): [number, number][] {
  const team = s.players[player]?.team;
  const own = targets ? s.units.filter((u) => u.owner === player && takesUnit(targets, rules, u, before.get(u.id))) : [];
  const hurt = s.units.filter((u) => {
    const was = before.get(u.id);
    return u.carriedBy === null && s.players[u.owner]?.team !== team && !!was && u.hp < was.hp;
  });
  return [...own, ...hurt].map((u) => [u.x, u.y]);
}
