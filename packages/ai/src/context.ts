import {
  isProperty,
  reachableTiles,
  sameTeam,
  structureDangerTiles,
  tileIndex,
  unitStats,
  visibleTiles,
  type GameState,
  type Ruleset,
  type TerrainId,
  type Unit,
} from '@awm/engine';
import { forecast, movedTo, threatTiles, visibleUnitAt, type View } from './options.js';
import { aiRandom, GREEDY, type Level } from './levels.js';
import { type ArmyCounts, type Purse } from './build.js';

/** What one decision knows of the board (fog, enemy fire, objectives) and the danger of a tile. */

/** How much each kind of property is worth taking. */
export const PROPERTY_VALUE: Partial<Record<TerrainId, number>> = {
  hq: 20000,
  lab: 8000,
  base: 6000,
  airport: 4500,
  port: 4000,
  comTower: 4000,
  city: 3000,
};

/** What the AI's team knows, shared by every evaluation during one decision. */
export interface Context {
  s: GameState;
  rules: Ruleset;
  level: Level;
  rand: () => number;
  me: number;
  view: View;
  enemies: Unit[];
  /** Per visible enemy: tiles it can fire at this turn (computed on first use, see threatsOf). */
  threats?: Threat[];
  /** Tile -> damage of the enemy structures' next shots (computed on first use, see mapFireOf). */
  mapFire?: Map<number, number>;
  aims: Aims;
  /** Weight of danger from the balance of forces: below 1 when this army outweighs the enemy it sees. */
  caution: number;
  /** distanceField results and per-tile move costs, valid for this decision (units do not matter). */
  fields: Map<string, Float64Array>;
  costs: Map<string, Int8Array>;
  /**
   * stranded() result and the unit count and day it was computed for. quickTurn
   * keeps one context for a whole simulated turn, so the list is recomputed
   * only when units are added or removed (a cheap approximation it relies on).
   */
  strandedKey?: number;
  strandedCache?: Unit[];
  properties?: number[];
  /** bestBuild's inputs, computed once per decision (decide never changes the state it reads). */
  army?: ArmyCounts;
  purse?: Purse;
}

interface Threat {
  unit: Unit;
  tiles: Set<number>;
}

/** What the mission's objectives ask of this army (see engine objectives.ts). */
interface Aims {
  /** Tiles to capture, to stand on; own tiles an enemy objective wants (to defend). */
  capture: Set<number>;
  reach: Set<number>;
  defend: Set<number>;
  seams: boolean;
  /** Structure types to destroy ('*': any). */
  structures: Set<string>;
  /** Own units to keep alive. */
  protect: Set<number>;
}

function aimsFor(s: GameState, me: number): Aims {
  const a: Aims = { capture: new Set(), reach: new Set(), defend: new Set(), seams: false, structures: new Set(), protect: new Set() };
  s.objectives.forEach((o, i) => {
    const mine = sameTeam(s, o.player, me);
    if (o.type === 'capture') for (const t of o.tiles) (mine ? a.capture : a.defend).add(tileIndex(s, t.x, t.y));
    else if (o.type === 'reach') (mine ? a.reach : a.defend).add(tileIndex(s, o.x, o.y));
    else if (o.type === 'destroySeams' && mine) a.seams = true;
    else if (o.type === 'destroyStructures' && mine) a.structures.add(o.kind ?? '*');
    else if (o.type === 'protectUnit' && o.player === me) {
      const id = s.objectiveUnits[i];
      if (id != null) a.protect.add(id);
    }
    else if (o.type === 'eliminateType' && o.target === me) {
      // Losing the last ones of the type loses the game: keep them safe.
      const left = s.units.filter((u) => u.owner === me && u.type === o.unit);
      if (left.length <= 2) for (const u of left) a.protect.add(u.id);
    }
  });
  return a;
}

export function context(s: GameState, rules: Ruleset, level: Level = GREEDY): Context {
  const me = s.current;
  const team = s.players[me]!.team;
  const view: View = { team, vis: visibleTiles(s, rules, team) };
  const enemies = s.units.filter((u) => u.carriedBy === null && !sameTeam(s, u.owner, me) && visibleUnitAt(s, view, u.x, u.y) === u);
  const worth = (us: Unit[]) => us.reduce((v, u) => v + (unitStats(rules, u.type).cost * u.hp) / 100, 0);
  const mine = worth(s.units.filter((u) => u.owner === me));
  const theirs = worth(enemies);
  const caution = theirs > 0 ? Math.min(1.2, Math.max(0.4, theirs / Math.max(1, mine))) : 1;
  return { s, rules, level, rand: aiRandom(s), me, view, enemies, aims: aimsFor(s, me), caution, fields: new Map(), costs: new Map() };
}

/**
 * The enemy fire maps only danger() reads. They are the costliest part of a
 * context and many contexts never need them (a rollout's fog filter, a
 * decision that only deploys or ends the turn), so they are built lazily from
 * the state as it is at the first call: a caller that changes the state
 * while keeping the context must call these first (see quickTurn).
 */
export function threatsOf(c: Context): Threat[] {
  return (c.threats ??= c.enemies.map((unit) => ({ unit, tiles: threatTiles(c.s, c.rules, unit, reachableTiles(c.s, c.rules, unit).keys()) })));
}

export function mapFireOf(c: Context): Map<number, number> {
  return (c.mapFire ??= structureDangerTiles(c.s, c.rules, c.view.team));
}

export const cost = (c: Context, u: Unit) => unitStats(c.rules, u.type).cost;

/** Funds the unit could expect to lose standing on tile `idx` this enemy turn, at most its own value. */
export function danger(c: Context, u: Unit, idx: number): number {
  const x = idx % c.s.width;
  const y = Math.floor(idx / c.s.width);
  const at = movedTo(u, x, y);
  // Every enemy cannot fire at the same unit: the worst hit counts in full, the others in part.
  const hits: number[] = [];
  for (const t of threatsOf(c)) {
    if (!t.tiles.has(idx)) continue;
    const f = forecast(c.s, c.rules, t.unit, t.unit.x, t.unit.y, at);
    if (f && f.damage > 0) hits.push(Math.min(f.damage, u.hp));
  }
  hits.sort((a, b) => b - a);
  // Map weapons (cannons, laser...) never destroy: they leave 1 HP.
  const fire = Math.min(mapFireOf(c).get(idx) ?? 0, u.hp - 1);
  const lost = hits.reduce((sum, h, i) => sum + (i === 0 ? h : h * 0.35), 0) + fire;
  return (Math.min(lost, u.hp) / 100) * cost(c, u);
}

/**
 * Indices of the property tiles, in board order, for scans that only care
 * about properties. Still valid while quickTurn plays on: no tile becomes a
 * property during a game (the engine only turns an HQ into a city, and other
 * tiles into plain, broken seams or used silos), and callers re-check each
 * tile with capturable().
 */
export function propertyTiles(c: Context): number[] {
  if (!c.properties) {
    c.properties = [];
    for (let i = 0; i < c.s.tiles.length; i++) if (isProperty(c.s.tiles[i]!.terrain)) c.properties.push(i);
  }
  return c.properties;
}

export function capturable(c: Context, idx: number): boolean {
  const t = c.s.tiles[idx]!;
  return isProperty(t.terrain) && (t.owner === null || !sameTeam(c.s, t.owner, c.me));
}
