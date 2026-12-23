import {
  guardedIds,
  isProperty,
  objectiveStructures,
  PIPE_SEAM_HP,
  playerAt,
  sameTeam,
  seamWeapon,
  structureTargetTile,
  structureWeapon,
  tileAt,
  tileIndex,
  unitStats,
  type GameState,
  type Objective,
  type PlayerIndex,
  type Ruleset,
  type TerrainId,
  type Unit,
} from '@awm/engine';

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

/** A mission objective met is worth this much (it ends the game, which `evaluate` already counts); its parts share it. */
const OBJECTIVE = 20000;
/** Each tile between an objective and the closest unit that can work on it costs this much. */
const PULL = 300;

const distance = (u: Unit, x: number, y: number) => Math.abs(u.x - x) + Math.abs(u.y - y);

/** The closest of `units` to (x, y), in tiles; with none left, the whole map away (losing the last one costs). */
function closest(s: GameState, units: Unit[], x: number, y: number): number {
  return units.length ? Math.min(...units.map((u) => distance(u, x, y))) : s.width + s.height;
}

/**
 * How far `o`'s side has got with it, in funds: the share already done (structure HP taken off,
 * tiles owned or being captured, the guarded units' HP) less the distance of the closest unit that
 * can do the rest. The upper levels' search sees the mission this way; Dual Strike's computer
 * player (Normal) does not know objectives, as in the game.
 */
function objectiveProgress(s: GameState, rules: Ruleset, o: Objective, index: number): number {
  const side = s.units.filter((u) => sameTeam(s, u.owner, o.player));
  switch (o.type) {
    case 'destroyStructures': {
      const targets = objectiveStructures(s, o);
      if (!targets.length) return 0;
      const done = targets.reduce((n, st) => n + (st.destroyed ? 1 : 1 - st.hp / st.maxHp), 0);
      const standing = targets.filter((st) => !st.destroyed);
      const pull = standing.length
        ? Math.min(...standing.map((st) => closest(s, side.filter((u) => structureWeapon(rules, u, st)), ...structureTargetTile(st))))
        : 0;
      return (OBJECTIVE * done) / (o.count ?? targets.length) - PULL * pull;
    }
    case 'capture': {
      const maxCp = rules.general.capturePoints;
      const capturers = side.filter((u) => unitStats(rules, u.type).captures);
      let v = 0;
      for (const { x, y } of o.tiles) {
        const t = s.tiles[tileIndex(s, x, y)];
        if (!t) continue;
        if (t.owner !== null && sameTeam(s, t.owner, o.player)) v += OBJECTIVE / o.tiles.length;
        else v += (OBJECTIVE * (maxCp - t.capturePoints)) / maxCp / o.tiles.length - PULL * closest(s, capturers, x, y);
      }
      return v;
    }
    case 'reach':
      return -PULL * closest(s, side, o.x, o.y);
    case 'eliminateType':
      return -(OBJECTIVE / 4) * s.units.filter((u) => u.owner === o.target && u.type === o.unit).reduce((n, u) => n + u.hp / 100, 0);
    case 'protectUnit':
    case 'protectGroup': {
      // Shared over a group: every member is worth keeping (the game lost with the last one is counted by `evaluate`).
      const ids = guardedIds(s, index);
      const hp = s.units.reduce((n, u) => (ids.includes(u.id) ? n + u.hp : n), 0);
      return ids.length ? ((OBJECTIVE / 4) * hp) / 100 / ids.length : 0;
    }
    case 'destroySeams': {
      const broken = s.tiles.filter((t) => t.terrain === 'brokenSeam').length;
      const standing = s.tiles.flatMap((t, i) => (t.terrain === 'pipeSeam' ? [i] : []));
      const total = broken + standing.length;
      if (!total) return 0;
      const done = broken + standing.reduce((n, i) => n + 1 - (s.tiles[i]!.hp ?? 0) / PIPE_SEAM_HP, 0);
      const breakers = side.filter((u) => seamWeapon(rules, u));
      const pull = standing.length ? Math.min(...standing.map((i) => closest(s, breakers, i % s.width, Math.floor(i / s.width)))) : 0;
      return (OBJECTIVE * done) / total - PULL * pull;
    }
    case 'day':
    case 'timeLimit':
      return 0;
  }
}

/**
 * Units at their cost times their HP (ours for, the other teams' against),
 * properties held by either side, the share of the captures under way, and
 * the progress of each side with its mission objectives.
 * The allies' units count for nothing: they are not ours to spend.
 * A won game is worth everything, a lost one nothing.
 */
export function evaluate(s: GameState, rules: Ruleset, me: PlayerIndex): number {
  const team = playerAt(s, me).team;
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
      const t = tileAt(s, u.x, u.y);
      v += ((ours ? 1 : -1) * propertyValue(t.terrain) * (maxCp - t.capturePoints)) / maxCp;
    }
  }
  for (const t of s.tiles) {
    if (!isProperty(t.terrain) || t.owner === null) continue;
    v += sameTeam(s, t.owner, me) ? propertyValue(t.terrain) : -propertyValue(t.terrain);
  }
  s.objectives.forEach((o, i) => {
    v += (sameTeam(s, o.player, me) ? 1 : -1) * objectiveProgress(s, rules, o, i);
  });
  return v;
}
