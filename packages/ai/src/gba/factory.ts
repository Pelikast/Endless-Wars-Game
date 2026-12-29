import { fixesBug, isProperty, unitStats, type Ruleset, type TerrainId, type Unit, type UnitTypeId } from '@awm/engine';
import { phantom } from '../ds/kinds.js';
import { fillMoves } from '../ds/range.js';
import type { Turn } from './context.js';
import { LANDER_CARGO } from './fallback.js';
import { SEARCH_RADIUS } from './move.js';

/**
 * Where the GBA computer player builds (docs/research/gba-ai/build.md § 4):
 * the factory list of the purchases (sub_08060DAC; AW1 0x0806762C) and the
 * factory choice (sub_080611D8, sub_08061308, sub_08061668): each free
 * factory of the unit's class gets the flood distance from it to the nearest
 * goal of a kind, and the nearest factory wins.
 */

export type FactoryKind = 'base' | 'airport' | 'port';

/** A factory record (gUnknown_085766E4: x, y, class, priority). */
export interface Factory {
  idx: number;
  kind: FactoryKind;
  /** The flood distance to the kind's nearest goal; 0x7F until a choice runs (sub_08060DAC). */
  priority: number;
}

const FACTORIES: ReadonlySet<TerrainId> = new Set(['base', 'airport', 'port']);
/** The priority of an unset record (sub_08060DAC) and the bound of sub_08061668's pick. */
const UNSET = 0x7f;
const USED = 0xfe;

/** gUnknown_0857680F: a type's factory class (2 base, 4 airport, 6 port). */
export function factoryKind(rules: Ruleset, type: UnitTypeId): FactoryKind {
  const cls = unitStats(rules, type).unitClass;
  if (cls === 'plane' || cls === 'copter') return 'airport';
  return cls === 'navy' ? 'port' : 'base';
}

/** sub_08060DAC: the army's own bases, airports and ports with no unit on them (`deciding`, off the unit map, excepted), in property-list order (row-major). */
export function freeFactories(t: Turn, deciding?: Unit): Factory[] {
  const taken = new Set(t.s.units.filter((u) => u.carriedBy === null && u.id !== deciding?.id).map((u) => u.y * t.s.width + u.x));
  const out: Factory[] = [];
  t.s.tiles.forEach((tile, idx) => {
    if (tile.owner === t.me && FACTORIES.has(tile.terrain) && !taken.has(idx)) out.push({ idx, kind: tile.terrain as FactoryKind, priority: UNSET });
  });
  return out;
}

/**
 * The goal kinds of sub_08061308: 0 a property (or silo, gUnknown_085767D5)
 * the army does not own, 1 an own empty T-Copter, 2 a port or shoal, 3 an own
 * soldier, 4 an own unit a lander should ferry. `FERRIED` leaves out Rockets
 * and Missiles: AW1 reads gIsLanderCargoType one row off
 * (RateAiProductionSites 0x08067D18); a game with this fixed (`ferriedTypes`)
 * takes the types a Lander carries (`LANDER_CARGO`).
 */
type Goal = 'property' | 'tCopter' | 'shore' | 'soldier' | 'cargo';

const GOAL_TERRAIN: ReadonlySet<TerrainId> = new Set(['silo']);
const FERRIED: ReadonlySet<UnitTypeId> = new Set([
  'infantry', 'mech', 'mdTank', 'megatank', 'tank', 'recon', 'apc', 'neotank', 'piperunner', 'artillery', 'stealth', 'blackBomb', 'antiAir',
]);

function isGoal(t: Turn, goal: Goal, idx: number, unit: Unit | undefined): boolean {
  const tile = t.s.tiles[idx]!;
  switch (goal) {
    case 'property':
      return (isProperty(tile.terrain) || GOAL_TERRAIN.has(tile.terrain)) && tile.owner !== t.me;
    case 'shore':
      return tile.terrain === 'port' || tile.terrain === 'shoal';
    case 'tCopter':
      return unit?.type === 'tCopter' && unit.cargo.length === 0;
    case 'soldier':
      return unit?.type === 'infantry' || unit?.type === 'mech';
    case 'cargo':
      return !!unit && (t.game === 'aw1' && fixesBug(t.s, 'ferriedTypes') ? LANDER_CARGO : FERRIED).has(unit.type);
  }
}

/**
 * sub_08061308(class, kind): every free factory of the type's class gets the
 * distance from it to the nearest goal, by a flood with the bought type's
 * costs (a lander's goals: a T-Copter's) of radius 120; false as soon as one
 * factory finds no goal.
 */
function prioritise(t: Turn, type: UnitTypeId, goal: Goal, factories: Factory[]): boolean {
  const { s } = t;
  const own = new Map(s.units.filter((u) => u.owner === t.me && u.carriedBy === null).map((u) => [u.y * s.width + u.x, u]));
  const kind = factoryKind(t.rules, type);
  const mover = goal === 'cargo' ? 'tCopter' : type;
  for (const f of factories) {
    if (f.kind !== kind) continue;
    const plane = fillMoves(t, phantom(s.width, mover, f.idx, t.me), f.idx, SEARCH_RADIUS, false);
    let best = -1;
    plane.forEach((d, idx) => {
      if (d >= 0 && (best < 0 || d <= best) && isGoal(t, goal, idx, own.get(idx))) best = d;
    });
    if (best < 0) return false;
    f.priority = best;
  }
  return true;
}

/** sub_08061668: the factory of the class with the lowest priority (the first on ties). */
function lowest(factories: Factory[], kind: FactoryKind): Factory | null {
  let lim = USED;
  let pick: Factory | null = null;
  for (const f of factories) {
    if (f.kind === kind && f.priority < lim) {
      lim = f.priority;
      pick = f;
    }
  }
  return pick;
}

/**
 * sub_080611D8: a mode-5 unit takes the first free factory of its class;
 * others try the goal kinds in order (T-Copters their soldiers, Landers
 * their cargo, then properties for all, a T-Copter for soldiers, the shore
 * for air and sea units) and take the nearest factory of the first kind
 * every factory can reach; failing all, the first free factory of the class.
 */
export function chooseFactory(t: Turn, type: UnitTypeId, mode: number, factories: Factory[]): Factory | null {
  const kind = factoryKind(t.rules, type);
  if (mode !== 5) {
    const goals: Goal[] = [];
    if (type === 'tCopter') goals.push('soldier');
    if (type === 'lander') goals.push('cargo');
    goals.push('property');
    if (type === 'infantry' || type === 'mech') goals.push('tCopter');
    if (kind !== 'base') goals.push('shore');
    for (const goal of goals) if (prioritise(t, type, goal, factories)) return lowest(factories, kind);
  }
  return factories.find((f) => f.kind === kind) ?? null;
}
