import { isProperty, sameTeam, tileIndex, unitStats, type GameState, type PlayerIndex, type Ruleset, type TerrainId } from '@awm/engine';

/**
 * What a position is worth to one player, in funds, for the searches of the
 * upper levels (search.ts): they compare the boards their candidate moves
 * leave once played out through the opponents' turn, so the enemy's fire
 * has already struck and only what stands is counted.
 */

/** How much each kind of property is worth holding. */
const PROPERTY_VALUE: Partial<Record<TerrainId, number>> = {
  hq: 20000,
  lab: 8000,
  base: 6000,
  airport: 4500,
  port: 4000,
  comTower: 4000,
  city: 3000,
};
const OTHER_PROPERTY = 2000;

/** Weight of a property against the units: a city is worth about a Recon. */
const HOLD = 0.6;

const propertyValue = (terrain: TerrainId) => (PROPERTY_VALUE[terrain] ?? OTHER_PROPERTY) * HOLD;

/** The enemy's units weigh a tenth more than ours, so an even trade is worth making. */
const ENEMY = 1.1;

/**
 * Units at their cost times their HP (ours for, the other teams' against),
 * properties held by either side, and the share of the captures under way.
 * The allies' units count for nothing: they are not ours to spend.
 * A won game is worth everything, a lost one nothing.
 */
export function evaluate(s: GameState, rules: Ruleset, me: PlayerIndex): number {
  const team = s.players[me]!.team;
  if (s.winnerTeam !== null) return s.winnerTeam === team ? 1e12 : -1e12;
  let v = 0;
  const maxCp = rules.general.capturePoints;
  for (const u of s.units) {
    const ours = sameTeam(s, u.owner, me);
    const value = (unitStats(rules, u.type).cost * u.hp) / 100;
    if (u.owner === me) v += value;
    else if (!ours) v -= value * ENEMY;
    // A capture under way is that share of the property won by the capturer's side.
    if (u.capture > 0 && u.carriedBy === null) {
      const t = s.tiles[tileIndex(s, u.x, u.y)]!;
      v += ((ours ? 1 : -1) * propertyValue(t.terrain) * (maxCp - t.capturePoints)) / maxCp;
    }
  }
  for (const t of s.tiles) {
    if (!isProperty(t.terrain) || t.owner === null) continue;
    v += sameTeam(s, t.owner, me) ? propertyValue(t.terrain) : -propertyValue(t.terrain);
  }
  return v;
}
