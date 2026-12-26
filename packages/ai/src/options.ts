import {
  attackRange,
  canJoin,
  canSeeUnit,
  forecastDamage,
  combatantFor,
  hasSkill,
  inBounds,
  isProperty,
  firepowerBonus,
  pickWeapon,
  playerAt,
  reachableTiles,
  sameTeam,
  structureAt,
  seamWeapon,
  structureWeapon,
  tileIndex,
  tileMoveCost,
  unitCost,
  unitStats,
  type GameState,
  type Reach,
  type Ruleset,
  type TerrainId,
  type Unit,
  type UnitTypeId,
} from '@awm/engine';

/**
 * What a unit may do, computed from the board without changing it. Pure
 * functions shared by the client's controller and the AI.
 */

export type ActionId =
  | 'attack'
  | 'capture'
  | 'launch'
  | 'unload'
  | 'supply'
  | 'repair'
  | 'dive'
  | 'surface'
  | 'explode'
  | 'engulf'
  | 'join'
  | 'load'
  | 'wait';

export type Tile = [number, number];

/** What the acting team knows of the board (fog). */
export interface View {
  team: number;
  vis: Uint8Array;
}

const DIRS: readonly Tile[] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

const dist = (ax: number, ay: number, bx: number, by: number) => Math.abs(ax - bx) + Math.abs(ay - by);

/** The unit as if it stood on (x, y): what the engine sees once the move is done. */
export function movedTo(u: Unit, x: number, y: number): Unit {
  return { ...u, x, y };
}

/** A unit the acting team can see on (x, y), ignoring `exclude` (the unit being moved). */
export function visibleUnitAt(s: GameState, view: View, x: number, y: number, exclude?: number): Unit | undefined {
  const u = s.units.find((o) => o.x === x && o.y === y && o.carriedBy === null && o.id !== exclude);
  return u && canSeeUnit(s, view.vis, view.team, u) ? u : undefined;
}

/** ActingUnit_CanMoveTo: an Oozium may stop on a unit of another team. */
function canEngulf(s: GameState, u: Unit, o: Unit): boolean {
  return u.type === 'oozium' && !sameTeam(s, o.owner, u.owner);
}

function canBoard(rules: Ruleset, u: Unit, tr: Unit): boolean {
  const c = unitStats(rules, tr.type).carries;
  return tr.owner === u.owner && !!c && c.types.includes(u.type) && tr.cargo.length < c.capacity;
}

/** Where a unit can go: every reachable tile with its cheapest path, and the tiles it may stop on. */
export interface Moves {
  reach: Map<number, Reach>;
  /**
   * Reachable and empty as far as the team knows, or holding a unit it can
   * join or board. Paths may cross allied units, so `reach` keeps every tile.
   */
  ends: Set<number>;
}

/**
 * `stopsAt`: the enemy tiles the range does not cross. By default every unit on a tile in sight, dived
 * ones included, which is what the computer players read; a person's screen passes only the units its
 * army sees (the client's `moveRange`).
 */
export function destinations(s: GameState, rules: Ruleset, u: Unit, view: View, stopsAt = (x: number, y: number) => view.vis[tileIndex(s, x, y)] === 1): Moves {
  const reach = reachableTiles(s, rules, u, stopsAt);
  const ends = new Set<number>();
  for (const idx of reach.keys()) {
    const o = visibleUnitAt(s, view, idx % s.width, Math.floor(idx / s.width), u.id);
    if (!o || canJoin(s, rules, u, o) || canBoard(rules, u, o) || canEngulf(s, u, o)) ends.add(idx);
  }
  return { reach, ends };
}

/** Enemy units (and structures, pipe seams) the unit could fire at from (x, y). */
export function attackTargets(s: GameState, rules: Ruleset, u: Unit, x: number, y: number, moved: boolean, view: View): Tile[] {
  const st = unitStats(rules, u.type);
  if (st.maxRange === 0 || (moved && st.minRange > 1)) return [];
  const at = movedTo(u, x, y);
  const [minR, maxR] = attackRange(s, rules, at);
  const out: Tile[] = [];
  for (let ty = y - maxR; ty <= y + maxR; ty++) {
    for (let tx = x - maxR; tx <= x + maxR; tx++) {
      const d = dist(x, y, tx, ty);
      if (d < minR || d > maxR || !inBounds(s, tx, ty)) continue;
      const target = visibleUnitAt(s, view, tx, ty, u.id);
      const structure = target ? undefined : structureAt(s, tx, ty);
      if (target) {
        if (!sameTeam(s, target.owner, u.owner) && pickWeapon(rules, at, target)) out.push([tx, ty]);
      } else if (structure) {
        if ((structure.owner === null || !sameTeam(s, structure.owner, u.owner)) && structureWeapon(rules, at, structure)) out.push([tx, ty]);
      } else if (s.tiles[tileIndex(s, tx, ty)]!.terrain === 'pipeSeam') {
        if (seamWeapon(rules, at)) out.push([tx, ty]);
      }
    }
  }
  return out;
}

/** Free tiles next to (x, y) where `cargo` can be dropped. */
export function dropTiles(
  s: GameState,
  rules: Ruleset,
  transport: Unit,
  cargo: Unit,
  x: number,
  y: number,
  view: View,
  taken: Tile[] = [],
): Tile[] {
  if (tileMoveCost(s, rules, cargo, x, y) < 0) return [];
  const out: Tile[] = [];
  for (const [dx, dy] of DIRS) {
    const tx = x + dx;
    const ty = y + dy;
    if (!inBounds(s, tx, ty) || tileMoveCost(s, rules, cargo, tx, ty) < 0) continue;
    if (visibleUnitAt(s, view, tx, ty, transport.id)) continue;
    if (taken.some(([a, b]) => a === tx && b === ty)) continue;
    out.push([tx, ty]);
  }
  return out;
}

/** Own units next to (x, y), for Supply and Repair. */
export function adjacentAllies(s: GameState, u: Unit, x: number, y: number): Unit[] {
  return s.units.filter((o) => o.id !== u.id && o.owner === u.owner && o.carriedBy === null && dist(o.x, o.y, x, y) === 1);
}

/** The action menu once `u` has moved to (x, y), in the games' order. */
export function availableActions(s: GameState, rules: Ruleset, u: Unit, x: number, y: number, view: View): ActionId[] {
  const moved = u.x !== x || u.y !== y;
  const st = unitStats(rules, u.type);
  const occupant = visibleUnitAt(s, view, x, y, u.id);
  if (occupant) {
    if (canJoin(s, rules, u, occupant)) return ['join'];
    if (canBoard(rules, u, occupant)) return ['load'];
    if (canEngulf(s, u, occupant)) return ['engulf'];
    return [];
  }
  const out: ActionId[] = [];
  if (attackTargets(s, rules, u, x, y, moved, view).length) out.push('attack');
  const t = s.tiles[tileIndex(s, x, y)]!;
  if (st.captures && isProperty(t.terrain) && (t.owner === null || !sameTeam(s, t.owner, u.owner))) out.push('capture');
  if (t.terrain === 'silo' && st.unitClass === 'foot') out.push('launch');
  if (u.cargo.some((id) => {
    const c = s.units.find((o) => o.id === id);
    return c && dropTiles(s, rules, u, c, x, y, view).length > 0;
  })) out.push('unload');
  if ((u.type === 'apc' || u.type === 'blackBoat') && adjacentAllies(s, u, x, y).length) out.push('supply');
  if (u.type === 'blackBoat' && adjacentAllies(s, u, x, y).length) out.push('repair');
  if ((u.type === 'sub' || u.type === 'stealth') && !u.dived) out.push('dive');
  if (u.dived) out.push('surface');
  if (u.type === 'blackBomb') out.push('explode');
  out.push('wait');
  return out;
}

/** Tiles the unit threatens this turn: every tile it could fire at after moving to one of `from`. */
export function threatTiles(s: GameState, rules: Ruleset, u: Unit, from: Iterable<number>): Set<number> {
  const st = unitStats(rules, u.type);
  const out = new Set<number>();
  if (st.maxRange === 0) return out;
  const origins = st.minRange > 1 ? [tileIndex(s, u.x, u.y)] : [...from];
  for (const idx of origins) {
    const x = idx % s.width;
    const y = Math.floor(idx / s.width);
    const [minR, maxR] = attackRange(s, rules, movedTo(u, x, y));
    for (let ty = y - maxR; ty <= y + maxR; ty++) {
      for (let tx = x - maxR; tx <= x + maxR; tx++) {
        const d = dist(x, y, tx, ty);
        if (d >= minR && d <= maxR && inBounds(s, tx, ty)) out.add(tileIndex(s, tx, ty));
      }
    }
  }
  return out;
}

interface Forecast {
  /** Damage in percent of a full unit, no luck. */
  damage: number;
  /** Counterattack after that hit, or null when the target cannot answer (or dies). */
  counter: number | null;
}

/** Forecast shown before firing from (x, y) at the unit on (tx, ty). */
export function forecast(s: GameState, rules: Ruleset, u: Unit, x: number, y: number, target: Unit): Forecast | null {
  const at = movedTo(u, x, y);
  const w = pickWeapon(rules, at, target, firepowerBonus(s, rules, at));
  if (!w) return null;
  const damage = forecastDamage(rules.base, combatantFor(s, rules, at, w.chart, target.type), combatantFor(s, rules, target, 0, at.type));
  const left = target.hp - damage;
  let counter: number | null = null;
  const back = dist(x, y, target.x, target.y) === 1 ? pickWeapon(rules, target, at, firepowerBonus(s, rules, target)) : null;
  if (left > 0 && back && unitStats(rules, target.type).minRange === 1) {
    const hurt = { ...target, hp: left };
    counter = forecastDamage(rules.base, combatantFor(s, rules, hurt, back.chart, at.type), combatantFor(s, rules, at, 0, target.type));
  }
  return { damage, counter };
}

interface BuildOption {
  type: UnitTypeId;
  cost: number;
  affordable: boolean;
}

/** Units the current player can deploy on (x, y), or null if it is not one of their free factories. */
export function buildOptions(s: GameState, rules: Ruleset, x: number, y: number): BuildOption[] | null {
  const p = playerAt(s, s.current);
  const t = s.tiles[tileIndex(s, x, y)]!;
  if (t.owner !== p.index) return null;
  if (s.units.some((u) => u.x === x && u.y === y && u.carriedBy === null)) return null;
  const ground = ['foot', 'directVehicle', 'indirectVehicle'];
  const factory: Partial<Record<TerrainId, string[]>> = { base: ground, airport: ['plane', 'copter'], port: ['navy'] };
  if (hasSkill(s, p.index, 'deployFromCities')) factory.city = ground;
  const classes = factory[t.terrain];
  if (!classes) return null;
  const banned = new Set(rules.choice.bannedUnits ?? []);
  const out: BuildOption[] = [];
  for (const [type, st] of Object.entries(rules.units) as [UnitTypeId, NonNullable<Ruleset['units'][UnitTypeId]>][]) {
    if (banned.has(type) || !classes.includes(st.unitClass)) continue;
    const cost = unitCost(s, rules, p.index, type);
    out.push({ type, cost, affordable: cost <= p.funds });
  }
  return out.sort((a, b) => a.cost - b.cost);
}

/** Units of the current player that can still act, in reading order. */
export function readyUnits(s: GameState): Unit[] {
  return s.units
    .filter((u) => u.owner === s.current && !u.done && u.carriedBy === null)
    .sort((a, b) => a.y - b.y || a.x - b.x);
}
