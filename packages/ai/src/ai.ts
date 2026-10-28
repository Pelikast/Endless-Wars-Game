import {
  applyAction,
  attackRange,
  canUsePower,
  canUseTagPower,
  tagPartnerCost,
  cloneData,
  seedRng,
  inBounds,
  isProperty,
  pickWeapon,
  reachableTiles,
  sameTeam,
  shownHp,
  standingStructures,
  structureAt,
  structureDangerTiles,
  structureTargetTile,
  structureWeapon,
  seamWeapon,
  forecastStructureDamage,
  tileIndex,
  tileMoveCost,
  unitStats,
  visibleTiles,
  walkPath,
  type Action,
  type GameState,
  type Reach,
  type Ruleset,
  type TerrainId,
  type Then,
  type Unit,
  type UnitTypeId,
} from '@awm/engine';
import {
  adjacentAllies,
  attackTargets,
  buildOptions,
  canBoard,
  canJoin,
  destinations,
  dropTiles,
  dist,
  forecast,
  movedTo,
  readyUnits,
  threatTiles,
  visibleUnitAt,
  type View,
} from './options.js';

/**
 * A heuristic AI in the spirit of the games' own: every unit weighs each
 * tile it can reach and each thing it can do there (fire, capture, wait),
 * in funds-like points, and the best move on the board is played first.
 * Factories then deploy what best counters the enemies it can see.
 *
 * It plays fair: it only knows what its team sees in fog. It is
 * deterministic: the lower levels' mistakes and the searches' luck are drawn
 * from generators seeded by the state, so the same state always gets the
 * same answer at a given level. Ranked games rely on this: the server
 * replays them and requires every computer move to be exactly this one
 * (packages/online/src/validate.ts), so any change to the scores, to the
 * order options are generated or compared in, or to the random draws
 * changes which games verify.
 */

/** How much each kind of property is worth taking. */
const PROPERTY_VALUE: Partial<Record<TerrainId, number>> = {
  hq: 20000,
  lab: 8000,
  base: 6000,
  airport: 4500,
  port: 4000,
  comTower: 4000,
  city: 3000,
};

const DIRS: readonly [number, number][] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

interface Choice {
  score: number;
  action: Action;
}

export const AI_LEVELS = ['easy', 'normal', 'hard', 'extreme', 'impossible'] as const;
export type AiLevel = (typeof AI_LEVELS)[number];

/**
 * What changes from one level to the next. The lower levels make mistakes
 * on purpose; the upper ones search: they try their best few moves to the
 * end of the turn and keep the one that leaves the best position.
 */
interface Level {
  /** Random spread added to every score (funds-like points). */
  noise: number;
  /** Chance that a unit plays any of its options at random. */
  blunder: number;
  /** How much the unit cares about the fire it walks into (1: fully). */
  danger: number;
  /** Whether it subtracts the counterattack from an attack's value. */
  counter: boolean;
  powers: 'never' | 'super' | 'search';
  builds: 'random' | 'basic' | 'counter';
  /** Chance to deploy on each free factory. */
  spend: number;
  /** Candidate moves played out through the opponent's next turn (0: no search). */
  search: number;
  /** Simulations per candidate, averaged (each draws its own luck). */
  samples: number;
  /** Chance to play the second-best candidate instead of the best. */
  slip: number;
  /** Buys what the funds allow per free factory (else the best value per G). */
  budget: boolean;
  /** Fears danger less when its army outweighs the enemy it sees. */
  bold: boolean;
  /** Danger shared with nearby own fighters: the weight is divided by 1 + group x their number (an army advances together). */
  group: number;
}

/** Exported for the tuning arena (scripts/arena.test.ts). */
export const LEVELS: Record<AiLevel, Level> = {
  easy: { noise: 4000, blunder: 0.35, danger: 0, counter: false, powers: 'never', builds: 'random', spend: 0.5, search: 0, samples: 1, slip: 0, budget: false, bold: false, group: 0 },
  normal: { noise: 1500, blunder: 0.12, danger: 0.4, counter: true, powers: 'super', builds: 'basic', spend: 0.8, search: 0, samples: 1, slip: 0, budget: true, bold: true, group: 0 },
  hard: { noise: 300, blunder: 0.02, danger: 1, counter: true, powers: 'super', builds: 'counter', spend: 1, search: 0, samples: 1, slip: 0, budget: true, bold: true, group: 0.3 },
  extreme: { noise: 0, blunder: 0, danger: 1, counter: true, powers: 'search', builds: 'counter', spend: 1, search: 3, samples: 1, slip: 0, budget: true, bold: true, group: 0.3 },
  impossible: { noise: 0, blunder: 0, danger: 1, counter: true, powers: 'search', builds: 'counter', spend: 1, search: 10, samples: 1, slip: 0, budget: true, bold: true, group: 0.3 },
};

/** The plain greedy player used inside searches. */
const GREEDY: Level = { ...LEVELS.hard, noise: 0, blunder: 0, search: 0 };

/**
 * Deterministic random numbers for the AI's own mistakes, seeded from the
 * board (never drawn from the game's luck generator, so it changes no roll).
 */
function aiRandom(s: GameState): () => number {
  let done = 0;
  for (const u of s.units) if (u.done) done++;
  let h = (s.rng[0] ^ Math.imul(s.day, 0x9e3779b1) ^ Math.imul(s.current + 1, 0x85ebca6b) ^ Math.imul(done + 7, 0xc2b2ae35)) >>> 0;
  return () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What the AI's team knows, shared by every evaluation during one decision. */
interface Context {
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

function context(s: GameState, rules: Ruleset, level: Level = GREEDY): Context {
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
function threatsOf(c: Context): Threat[] {
  return (c.threats ??= c.enemies.map((unit) => ({ unit, tiles: threatTiles(c.s, c.rules, unit, reachableTiles(c.s, c.rules, unit).keys()) })));
}

function mapFireOf(c: Context): Map<number, number> {
  return (c.mapFire ??= structureDangerTiles(c.s, c.rules, c.view.team));
}

const cost = (c: Context, u: Unit) => unitStats(c.rules, u.type).cost;

/** Funds the unit could expect to lose standing on tile `idx` this enemy turn, at most its own value. */
function danger(c: Context, u: Unit, idx: number): number {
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
 * Move points from every tile to the nearest goal for this unit's movement
 * type (Dijkstra from the goals, units ignored). Infinity: unreachable.
 */
function distanceField(c: Context, u: Unit, goals: number[]): Float64Array {
  const { s } = c;
  // Units are ignored: the field depends only on how the unit moves and on the goals.
  const moveType = unitStats(c.rules, u.type).moveType;
  let h = 0x811c9dc5;
  for (const g of goals) h = Math.imul(h ^ g, 0x01000193);
  const key = `${u.owner}|${moveType}|${goals.length}|${h >>> 0}`;
  const cached = c.fields.get(key);
  if (cached) return cached;
  const costKey = `${u.owner}|${moveType}`;
  let costs = c.costs.get(costKey);
  if (!costs) {
    costs = new Int8Array(s.width * s.height);
    for (let i = 0; i < costs.length; i++) costs[i] = tileMoveCost(s, c.rules, u, i % s.width, Math.floor(i / s.width));
    c.costs.set(costKey, costs);
  }
  const d = new Float64Array(s.width * s.height).fill(Infinity);
  c.fields.set(key, d);
  const queue: number[] = [];
  for (const g of goals) {
    if (d[g] === 0) continue;
    d[g] = 0;
    queue.push(g);
  }
  // Costs are small integers: a bucket queue keeps it linear.
  const buckets: number[][] = [queue];
  for (let k = 0; k < buckets.length; k++) {
    for (const idx of buckets[k] ?? []) {
      if (d[idx] !== k) continue;
      const x = idx % s.width;
      const y = Math.floor(idx / s.width);
      const enter = costs[idx]!;
      // Goals the unit cannot stand on (a ship to shoot at) still pull from their neighbours.
      const step = enter > 0 ? enter : k === 0 ? 1 : -1;
      if (step < 0) continue;
      for (const [dx, dy] of DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        if (!inBounds(s, nx, ny)) continue;
        const n = tileIndex(s, nx, ny);
        const nd = k + step;
        if (nd < d[n]!) {
          d[n] = nd;
          (buckets[nd] ??= []).push(n);
        }
      }
    }
  }
  return d;
}

/**
 * Indices of the property tiles, in board order, for scans that only care
 * about properties. Still valid while quickTurn plays on: no tile becomes a
 * property during a game (the engine only turns an HQ into a city, and other
 * tiles into plain, broken seams or used silos), and callers re-check each
 * tile with capturable().
 */
function propertyTiles(c: Context): number[] {
  if (!c.properties) {
    c.properties = [];
    for (let i = 0; i < c.s.tiles.length; i++) if (isProperty(c.s.tiles[i]!.terrain)) c.properties.push(i);
  }
  return c.properties;
}

function capturable(c: Context, idx: number): boolean {
  const t = c.s.tiles[idx]!;
  return isProperty(t.terrain) && (t.owner === null || !sameTeam(c.s, t.owner, c.me));
}

/** Where a unit wants to go when it has nothing better to do this turn. */
function goals(c: Context, u: Unit): number[] {
  const { s, rules } = c;
  const st = unitStats(rules, u.type);
  const out: number[] = [];
  // A loaded transport heads for where its cargo can be dropped close to the cargo's own goals.
  if (u.cargo.length) {
    const cargo = s.units.find((o) => o.id === u.cargo[0]);
    if (cargo) {
      const drops = dropGoals(c, movedTo(cargo, u.x, u.y));
      if (drops.length) return drops;
    }
  }
  // An empty transport goes to fetch the foot soldiers that are far from (or cut off from) their goals.
  if (st.carries && st.maxRange === 0) {
    for (const o of stranded(c)) if (canBoard(rules, o, u)) out.push(tileIndex(s, o.x, o.y));
    if (out.length) return out;
  }
  // Badly hurt: back to an own property that repairs it.
  if (shownHp(u.hp) <= 3 && !(st.captures && u.capture)) {
    for (let i = 0; i < s.tiles.length; i++) {
      const t = s.tiles[i]!;
      if (t.owner === c.me && st.repairOn.includes(t.terrain)) out.push(i);
    }
    if (out.length) return out;
  }
  // The mission's objective first: the tile to reach, the tiles to capture.
  if (c.aims.reach.size) return [...c.aims.reach];
  if (st.captures) {
    for (const i of c.aims.capture) if (capturable(c, i)) out.push(i);
    if (out.length) return out;
    for (const i of propertyTiles(c)) if (capturable(c, i)) out.push(i);
    if (out.length) return out;
  }
  if (st.maxRange > 0) {
    for (const e of c.enemies) {
      if (!pickWeapon(rules, u, e)) continue;
      const [minR, maxR] = attackRange(s, rules, movedTo(u, e.x, e.y));
      for (let y = e.y - maxR; y <= e.y + maxR; y++) {
        for (let x = e.x - maxR; x <= e.x + maxR; x++) {
          const d = dist(x, y, e.x, e.y);
          if (d >= minR && d <= maxR && inBounds(s, x, y)) out.push(tileIndex(s, x, y));
        }
      }
    }
    // Pipe seams to break when that is the objective.
    if (c.aims.seams && seamWeapon(rules, u)) {
      for (let i = 0; i < s.tiles.length; i++) {
        if (s.tiles[i]!.terrain !== 'pipeSeam') continue;
        const tx = i % s.width;
        const ty = Math.floor(i / s.width);
        const [minR, maxR] = attackRange(s, rules, movedTo(u, tx, ty));
        for (let y = ty - maxR; y <= ty + maxR; y++) {
          for (let x = tx - maxR; x <= tx + maxR; x++) {
            const d = dist(x, y, tx, ty);
            if (d >= minR && d <= maxR && inBounds(s, x, y)) out.push(tileIndex(s, x, y));
          }
        }
      }
    }
    // Enemy structures it can damage (the only target when an army fights through them).
    for (const structure of s.structures) {
      if (structure.destroyed || (structure.owner !== null && sameTeam(s, structure.owner, c.me)) || !structureWeapon(rules, u, structure)) continue;
      const [tx, ty] = structureTargetTile(structure);
      const [minR, maxR] = attackRange(s, rules, movedTo(u, tx, ty));
      for (let y = ty - maxR; y <= ty + maxR; y++) {
        for (let x = tx - maxR; x <= tx + maxR; x++) {
          const d = dist(x, y, tx, ty);
          if (d >= minR && d <= maxR && inBounds(s, x, y)) out.push(tileIndex(s, x, y));
        }
      }
    }
    if (out.length) return out;
  }
  // Nothing in sight: head for the enemy's properties, else stay with the army.
  for (let i = 0; i < s.tiles.length; i++) {
    const t = s.tiles[i]!;
    if (t.owner !== null && !sameTeam(s, t.owner, c.me)) out.push(i);
  }
  if (out.length && st.maxRange > 0) return out;
  for (const o of s.units) if (o.owner === c.me && o.id !== u.id && o.carriedBy === null && unitStats(rules, o.type).maxRange > 0) out.push(tileIndex(s, o.x, o.y));
  return out;
}

/** Tiles a transport should reach to drop `cargo` (at the transport's place) near its goals. */
function dropGoals(c: Context, cargo: Unit): number[] {
  const { s } = c;
  const cf = distanceField(c, cargo, goals(c, cargo));
  const near = 2 * unitStats(c.rules, cargo.type).move;
  const out = new Set<number>();
  for (let i = 0; i < cf.length; i++) {
    if (!(cf[i]! <= near)) continue;
    const x = i % s.width;
    const y = Math.floor(i / s.width);
    for (const [dx, dy] of DIRS) if (inBounds(s, x + dx, y + dy)) out.add(tileIndex(s, x + dx, y + dy));
  }
  return [...out];
}

/** Own capturing units (not carried) that are far from what they want to capture, or cut off from it. */
function stranded(c: Context): Unit[] {
  const { s, rules } = c;
  const key = s.units.length * 131 + s.day;
  if (c.strandedKey === key && c.strandedCache) return c.strandedCache;
  const out: Unit[] = [];
  for (const o of s.units) {
    const st = unitStats(rules, o.type);
    if (o.owner !== c.me || o.carriedBy !== null || !st.captures || o.capture) continue;
    const d = distanceField(c, o, goals(c, o))[tileIndex(s, o.x, o.y)]!;
    if (!(d <= 3 * st.move)) out.push(o);
  }
  c.strandedKey = key;
  c.strandedCache = out;
  return out;
}

function captureScore(c: Context, u: Unit, idx: number): number {
  const t = c.s.tiles[idx]!;
  const aim = c.aims.capture.has(idx);
  const value = (PROPERTY_VALUE[t.terrain] ?? 2000) * (aim ? 10 : 1);
  // Same rate as the engine's captureAmount for a CO-less unit; enough to rank captures.
  const left = t.capturePoints - shownHp(u.hp);
  // Completing an objective tile or an enemy HQ wins outright.
  if (left <= 0) return aim || (t.terrain === 'hq' && t.owner !== null) ? 1e9 : value * 2;
  return (value * (c.rules.general.capturePoints - left)) / c.rules.general.capturePoints + 800;
}

/** Everything one unit can do now, scored. */
function optionsFor(c: Context, u: Unit): Choice[] {
  const { s, rules } = c;
  const st = unitStats(rules, u.type);
  const { reach, ends } = destinations(s, rules, u, c.view);
  const field = distanceField(c, u, goals(c, u));
  const here = field[tileIndex(s, u.x, u.y)]!;
  const myCost = cost(c, u);
  const fragile = st.minRange > 1 || st.maxRange === 0;
  // A unit the mission needs alive keeps well away from danger.
  const dangerWeight = (fragile ? 0.9 : 0.4) * c.level.danger * (c.aims.protect.has(u.id) ? 4 : c.level.bold ? c.caution : 1);
  const perPoint = 60 + myCost / 60;
  const out: Choice[] = [];
  const cargoFields: Record<number, Float64Array> = {};
  // Own armed units on the board, for sharing out enemy fire (none when the level does not).
  const escort = c.level.group
    ? s.units.filter((o) => o.owner === c.me && o.id !== u.id && o.carriedBy === null && unitStats(rules, o.type).maxRange > 0)
    : [];
  const consider = (score: number, idx: number, then: Then) => {
    out.push({ score, action: { type: 'move', unit: u.id, path: pathFrom(s, reach, idx), then } });
  };
  for (const idx of ends) {
    const x = idx % s.width;
    const y = Math.floor(idx / s.width);
    const there = visibleUnitAt(s, c.view, x, y, u.id);
    // Oozium: engulfing destroys the unit outright.
    if (there && u.type === 'oozium' && !sameTeam(s, there.owner, c.me)) {
      consider(cost(c, there) * 1.6 + 1000, idx, { type: 'engulf' });
      continue;
    }
    if (there) {
      if (there.owner !== c.me) continue;
      const risk = danger(c, there, idx);
      if (canJoin(u, there)) {
        const score = joinScore(c, u, there);
        if (score > 0) consider(score - risk * dangerWeight * 0.5, idx, { type: 'join' });
      } else if (canBoard(rules, u, there) && st.captures && !u.capture) {
        // Ride when walking would take long, above all when the goal cannot be reached on foot.
        const d = field[idx]!;
        const score = Number.isFinite(d) ? (d > 3 * st.move ? 200 + d * perPoint * 0.3 : 0) : 3000;
        if (score > 0) consider(score - risk * dangerWeight * 0.5, idx, { type: 'load' });
      }
      continue;
    }
    const moved = x !== u.x || y !== u.y;
    const stars = rules.terrains[s.tiles[idx]!.terrain]?.defenseStars ?? 0;
    const air = st.unitClass === 'plane' || st.unitClass === 'copter';
    const cover = air ? 0 : stars * (myCost / 100);
    // Enemy fire is shared out among the units that advance together.
    let near = 0;
    for (const o of escort) if (dist(o.x, o.y, x, y) <= 2) near++;
    const risk = danger(c, u, idx) / (1 + c.level.group * Math.min(near, 4));
    // Fire.
    for (const [tx, ty] of attackTargets(s, rules, u, x, y, moved, c.view)) {
      const target = visibleUnitAt(s, c.view, tx, ty, u.id);
      if (!target) {
        // A structure: worth its share of a big unit, far more when it is what keeps its army alive.
        const structure = structureAt(s, tx, ty);
        if (!structure) {
          // Pipe seams: not worth the shells, unless breaking them is the objective.
          if (c.aims.seams) consider(9000 - risk * dangerWeight + cover * 0.3, idx, { type: 'attack', x: tx, y: ty });
          continue;
        }
        const dealt = forecastStructureDamage(s, rules, movedTo(u, x, y), structure);
        if (dealt <= 0) continue;
        const keeps = structure.owner !== null && !s.units.some((o) => o.owner === structure.owner);
        const aim = c.aims.structures.has('*') || c.aims.structures.has(structure.type);
        const worth = (keeps || aim ? 30000 : 12000) / Math.max(1, structure.owner === null ? 1 : standingStructures(s, structure.owner).length);
        const score = (dealt / structure.maxHp) * worth + (dealt >= structure.hp ? worth * 0.5 : 0) - risk * dangerWeight + cover * 0.3;
        if (score > 0) consider(score + 1000, idx, { type: 'attack', x: tx, y: ty });
        continue;
      }
      const f = forecast(s, rules, u, x, y, target);
      if (!f) continue;
      const dealt = Math.min(f.damage, target.hp);
      const kill = dealt >= target.hp;
      const tCost = cost(c, target);
      let score = (dealt / 100) * tCost * 1.2 + (kill ? tCost * 0.4 : 0);
      if (f.counter !== null && c.level.counter) score -= (Math.min(f.counter, u.hp) / 100) * myCost;
      // Stopping a capture matters more than the unit itself, above all one that would finish next turn.
      const prop = s.tiles[tileIndex(s, tx, ty)]!;
      if (target.capture && prop.owner !== null && sameTeam(s, prop.owner, c.me)) {
        const value = PROPERTY_VALUE[prop.terrain] ?? 2000;
        const finishing = shownHp(target.hp) >= prop.capturePoints;
        const stopped = kill || shownHp(target.hp - dealt) < prop.capturePoints;
        const vital = prop.terrain === 'hq' || c.aims.defend.has(tileIndex(s, tx, ty));
        score += finishing && stopped ? value * (vital ? 50 : 1) : value * (vital ? 3 : 0.3);
      }
      score -= risk * dangerWeight * (kill ? 0.6 : 1);
      score += cover * 0.3;
      if (score > 0) consider(score + 1000, idx, { type: 'attack', x: tx, y: ty });
    }
    // Capture.
    if (st.captures && capturable(c, idx)) consider(captureScore(c, u, idx) - risk * 0.3, idx, { type: 'capture' });
    // Unload near the cargo's goals.
    if (u.cargo.length) {
      const drops: { unit: number; x: number; y: number }[] = [];
      let score = 0;
      for (const id of u.cargo) {
        const cargo = s.units.find((o) => o.id === id);
        if (!cargo) continue;
        const cs = unitStats(rules, cargo.type);
        const cf = (cargoFields[id] ??= distanceField(c, cargo, goals(c, cargo)));
        let best: { x: number; y: number; v: number } | null = null;
        for (const [dx, dy] of dropTiles(s, rules, u, cargo, x, y, c.view, drops.map((d) => [d.x, d.y] as [number, number]))) {
          const di = tileIndex(s, dx, dy);
          if (!(cf[di]! <= 2 * cs.move)) continue;
          const v = 600 + (2 * cs.move - cf[di]!) * 150 + (cs.captures && capturable(c, di) ? 1500 : 0) - danger(c, cargo, di) * 0.5;
          if (!best || v > best.v) best = { x: dx, y: dy, v };
        }
        if (best) {
          drops.push({ unit: id, x: best.x, y: best.y });
          score += best.v;
        }
      }
      if (drops.length) consider(score - risk * dangerWeight + cover, idx, { type: 'unload', drops });
    }
    // Supply (APC, Black Boat).
    if (u.type === 'apc' || u.type === 'blackBoat') {
      const needy = adjacentAllies(s, u, x, y).filter((o) => {
        const os = unitStats(rules, o.type);
        return o.fuel < os.fuel / 2 || (os.ammo > 0 && o.ammo < os.ammo / 2);
      });
      if (needy.length) consider(600 * needy.length - risk * dangerWeight, idx, { type: 'supply' });
    }
    // Move and wait: closer to the goal, safer, on better ground.
    const d = field[idx]!;
    const progress = Number.isFinite(d) ? (Number.isFinite(here) ? here - d : 0) * perPoint - d * 2 : -10000;
    // Standing on the objective tile wins; standing on the one an enemy wants blocks it.
    const aim = c.aims.reach.has(idx) ? 1e9 : c.aims.defend.has(idx) ? 3000 : 0;
    consider(aim + progress - risk * dangerWeight + cover, idx, { type: 'wait' });
  }
  return out;
}

/** Worth of merging `u` into `o`: two weak units make one that can fight (extra HP comes back as funds). */
function joinScore(c: Context, u: Unit, o: Unit): number {
  if (u.capture || c.aims.protect.has(u.id) || c.aims.protect.has(o.id)) return 0;
  const hu = shownHp(u.hp);
  const ho = shownHp(o.hp);
  if (hu > 5 && ho > 5) return 0;
  const gained = Math.min(10, hu + ho) - Math.max(hu, ho);
  // Topping up a capture under way finishes it sooner.
  return 400 + (cost(c, u) * gained) / 15 + (o.capture ? 800 : 0);
}

/** The option a unit settles on at this level: the best, give or take noise and blunders. */
function pick(c: Context, options: Choice[]): Choice | null {
  if (!options.length) return null;
  const { noise, blunder } = c.level;
  if (blunder && c.rand() < blunder) return options[Math.floor(c.rand() * options.length)]!;
  let best: Choice | null = null;
  for (const o of options) {
    const score = noise ? o.score + (c.rand() - 0.5) * noise : o.score;
    if (!best || score > best.score) best = { score, action: o.action };
  }
  return best;
}

function pathFrom(s: GameState, reach: Map<number, Reach>, dest: number): [number, number][] {
  const path: [number, number][] = [];
  let cur = dest;
  while (cur !== -1) {
    const r = reach.get(cur);
    if (!r || r.prev === -1) break;
    path.push([cur % s.width, Math.floor(cur / s.width)]);
    cur = r.prev;
  }
  return path.reverse();
}

/** Base chart damage of `a` against `b` with full ammo. */
function chart(rules: Ruleset, a: UnitTypeId, b: UnitTypeId): number {
  const st = rules.units[a];
  if (!st) return 0;
  return Math.max(st.ammo > 0 ? st.primary?.[b] ?? 0 : 0, st.secondary?.[b] ?? 0);
}

/** What deployments weigh besides the factory: the same for every factory of one decision. */
interface ArmyCounts {
  /** Own units that capture, and that carry infantry. */
  capturers: number;
  carriers: number;
  /** Properties not yet held by the team. */
  toCapture: number;
}

function armyCounts(c: Context): ArmyCounts {
  const { s, rules } = c;
  const mine = s.units.filter((u) => u.owner === c.me);
  let toCapture = 0;
  for (const i of propertyTiles(c)) if (capturable(c, i)) toCapture++;
  return {
    capturers: mine.filter((u) => unitStats(rules, u.type).captures).length,
    carriers: mine.filter((u) => unitStats(rules, u.type).carries?.types.includes('infantry')).length,
    toCapture,
  };
}

interface Purse {
  /** The funds shared out between the factories still free this turn. */
  budget: number;
  /** Enemies in sight with the defence of their ground (air units have none); a guess when none is seen. */
  known: { type: UnitTypeId; stars: number }[];
  /** Tiles a new unit must be able to reach to be any use. */
  targets: number[];
}

function purse(c: Context): Purse {
  const { s, rules } = c;
  let free = 0;
  for (let i = 0; i < s.tiles.length; i++) {
    const t = s.tiles[i]!;
    const fx = i % s.width;
    const fy = Math.floor(i / s.width);
    if (t.owner === c.me && buildOptions(s, rules, fx, fy)?.some((o) => o.affordable)) free++;
  }
  const budget = s.players[c.me]!.funds / Math.max(1, free);
  const known: { type: UnitTypeId; stars: number }[] = c.enemies.length
    ? c.enemies.map((e) => {
        const cls = unitStats(rules, e.type).unitClass;
        const stars = cls === 'plane' || cls === 'copter' ? 0 : (rules.terrains[s.tiles[tileIndex(s, e.x, e.y)]!.terrain]?.defenseStars ?? 0);
        return { type: e.type, stars };
      })
    : (['infantry', 'tank', 'artillery'] as UnitTypeId[]).map((type) => ({ type, stars: 1 }));
  const targets = c.enemies.length
    ? c.enemies.map((e) => tileIndex(s, e.x, e.y))
    : s.tiles.flatMap((t, i) => (t.owner !== null && !sameTeam(s, t.owner, c.me) ? [i] : []));
  return { budget, known, targets };
}

/** What to deploy on a free factory, or null to save the money. */
function bestBuild(c: Context, x: number, y: number): Action | null {
  const { s, rules } = c;
  const options = buildOptions(s, rules, x, y)?.filter((o) => o.affordable);
  if (!options?.length) return null;
  const { capturers, toCapture, carriers } = (c.army ??= armyCounts(c));
  if (c.rand() >= c.level.spend) return null;
  if (c.level.builds === 'random') {
    const cheap = options.filter((o) => unitStats(rules, o.type).maxRange > 0 && o.cost <= 8000);
    const o = cheap[Math.floor(c.rand() * cheap.length)];
    return o ? { type: 'build', x, y, unitType: o.type } : null;
  }
  const foot = options.find((o) => o.type === 'infantry') ?? options.find((o) => unitStats(rules, o.type).captures);
  if (foot && capturers < Math.min(5, Math.ceil(toCapture / 2) + 1)) return { type: 'build', x, y, unitType: foot.type };
  // Foot soldiers stuck far from their goals: a transport to carry them.
  if (c.level.builds === 'counter' && carriers < Math.min(2, Math.ceil(stranded(c).length / 2))) {
    const ride = options.find((o) => unitStats(rules, o.type).carries?.types.includes('infantry'));
    if (ride) return { type: 'build', x, y, unitType: ride.type };
  }
  const { budget, known, targets } = (c.purse ??= purse(c));
  const scored: { type: UnitTypeId; score: number }[] = [];
  for (const o of options) {
    const st = unitStats(rules, o.type);
    if (st.maxRange === 0 || o.type === 'blackBomb') continue;
    // Ships on a lake and tanks on an island are wasted money.
    const probe: Unit = {
      id: -1, type: o.type, owner: c.me, x, y, hp: 100, fuel: st.fuel, ammo: st.ammo,
      done: true, dived: false, capture: 0, cargo: [], carriedBy: null, paralysed: false,
    };
    if (st.unitClass !== 'plane' && st.unitClass !== 'copter' && targets.length) {
      const field = distanceField(c, probe, targets);
      if (!Number.isFinite(field[tileIndex(s, x, y)]!)) continue;
    }
    let offense = 0;
    let exposure = 0;
    const direct = st.minRange <= 1;
    for (const { type: e, stars } of known) {
      const eCost = rules.units[e]?.cost ?? 0;
      // Entrenched enemies (mountains, forests, cities) take less, and strike back at whoever comes close.
      const dealt = Math.min(100, chart(rules, o.type, e)) * (1 - stars / 10);
      offense += (dealt / 100) * eCost;
      exposure += (Math.min(100, chart(rules, e, o.type)) / 100) * o.cost;
      if (c.level.builds === 'counter' && direct && unitStats(rules, e).minRange <= 1) {
        exposure += ((Math.min(100, chart(rules, e, o.type)) * Math.max(0, 1 - dealt / 100)) / 100) * o.cost;
      }
    }
    // Value per G, times what this factory can spend: a full purse buys strong units, not more infantry.
    const efficiency = (offense - 0.5 * exposure) / o.cost;
    const score = c.level.budget ? efficiency * Math.min(o.cost, budget) + o.cost / 40000 : (offense - 0.5 * exposure) / Math.sqrt(o.cost) + o.cost / 4000;
    if (efficiency > 0) scored.push({ type: o.type, score });
  }
  scored.sort((a, b) => b.score - a.score);
  // The basic level picks among the three best, not always the best.
  const choice = c.level.builds === 'basic' ? scored[Math.floor(c.rand() * Math.min(3, scored.length))] : scored[0];
  return choice ? { type: 'build', x, y, unitType: choice.type } : null;
}

/** Funds-like value of a position for player `me`, as far as its team can see. */
function evaluate(s: GameState, rules: Ruleset, me: number): number {
  const team = s.players[me]!.team;
  if (s.winnerTeam !== null) return s.winnerTeam === team ? 1e12 : -1e12;
  const c = context(s, rules);
  let v = 0;
  for (const u of s.units) {
    const value = (cost(c, u) * u.hp) / 100;
    if (u.owner === me) v += value;
    else if (!sameTeam(s, u.owner, me) && (u.carriedBy !== null || c.enemies.includes(u))) v -= value * 1.1;
  }
  const maxCp = rules.general.capturePoints;
  for (let i = 0; i < s.tiles.length; i++) {
    const t = s.tiles[i]!;
    if (!isProperty(t.terrain)) continue;
    const value = (PROPERTY_VALUE[t.terrain] ?? 2000) * 0.6;
    const mine = t.owner !== null && sameTeam(s, t.owner, me);
    if (t.owner !== null) v += mine ? value : -value;
    // Captures under way, ours or theirs.
    if (t.capturePoints < maxCp) v += ((mine ? -1 : 1) * value * (maxCp - t.capturePoints)) / maxCp;
  }
  for (const u of s.units) {
    if (u.owner !== me || u.carriedBy !== null) continue;
    const idx = tileIndex(s, u.x, u.y);
    v -= danger(c, u, idx) * 0.5;
    const g = goals(c, u);
    if (g.length) {
      const d = distanceField(c, u, g)[idx]!;
      if (Number.isFinite(d)) v -= d * (20 + cost(c, u) / 200);
    }
  }
  return v;
}

/**
 * Plays `first`, the rest of the turn and the opponents' next turn with the
 * greedy player, and scores the result. The simulation only holds the enemy
 * units the AI can see, and draws its own luck: it knows nothing a player
 * at its seat would not.
 */
function rollout(s: GameState, rules: Ruleset, first: Action, salt: number): number {
  const me = s.current;
  const sim = cloneData(s);
  const known = new Set(context(s, rules).enemies.map((u) => u.id));
  const hidden = new Set(sim.units.filter((u) => !sameTeam(sim, u.owner, me) && !known.has(u.carriedBy ?? u.id)).map((u) => u.id));
  sim.units = sim.units.filter((u) => !hidden.has(u.id));
  sim.rng = seedRng((s.rng[1] ^ salt) >>> 0);
  try {
    applyAction(sim, rules, first);
    // The rest of this turn, then each opponent's turn, until it is ours again.
    let opponents = false;
    for (let n = 0; n < 8 && sim.winnerTeam === null; n++) {
      if (sim.current === me && opponents) break;
      if (sim.current !== me) opponents = true;
      quickTurn(sim, rules);
    }
  } catch {
    return -Infinity;
  }
  return evaluate(sim, rules, me);
}

/**
 * Plays the current player's turn to its end as the greedy player would, but
 * cheaply, for the searches: the units are ranked once, then each picks its
 * best option when its time comes (seeing the board as it is by then).
 */
function quickTurn(s: GameState, rules: Ruleset): void {
  const me = s.current;
  // Powers first, as decide plays them.
  for (let n = 0; n < 3; n++) {
    const a = decide(s, rules, GREEDY, true);
    if (!a || s.winnerTeam !== null) break;
    applyAction(s, rules, a);
  }
  const c = context(s, rules, GREEDY);
  // Enemy fire as it stands before this turn's moves, like every other part of the context.
  threatsOf(c);
  mapFireOf(c);
  const order = readyUnits(s)
    .map((u) => ({ u, best: optionsFor(c, u).reduce((m, o) => Math.max(m, o.score), -Infinity) }))
    .sort((a, b) => b.best - a.best);
  for (const { u } of order) {
    if (s.winnerTeam !== null || s.current !== me) return;
    if (u.done || u.carriedBy !== null || !s.units.includes(u)) continue;
    const choice = pick(c, optionsFor(c, u));
    applyAction(s, rules, fogSafe(s, rules, choice?.action ?? { type: 'move', unit: u.id, path: [], then: { type: 'wait' } }));
  }
  // Units freed meanwhile (unloaded cargo does not act), deployments, then End turn.
  for (let n = 0; n < 200 && s.winnerTeam === null && s.current === me; n++) applyAction(s, rules, decide(s, rules, GREEDY));
}

/**
 * The next action for the player whose turn it is: a power, a unit's move,
 * a deployment, and finally End turn. Call it again after applying each one.
 */
export function nextAiAction(s: GameState, rules: Ruleset, level: AiLevel = 'hard'): Action {
  return decide(s, rules, LEVELS[level]);
}

function decide(s: GameState, rules: Ruleset, level: Level): Action;
function decide(s: GameState, rules: Ruleset, level: Level, powersOnly: true): Action | null;
function decide(s: GameState, rules: Ruleset, level: Level, powersOnly = false): Action | null {
  const me = s.current;
  const p = s.players[me]!;
  const ready = readyUnits(s);
  const turnStart = ready.length === s.units.filter((u) => u.owner === me && u.carriedBy === null).length;
  const powers: Action[] = [];
  if (p.co && turnStart && level.powers !== 'never') {
    // Dual Strike tag pair: both Supers and a second turn beat any single power.
    if (canUseTagPower(s, rules, me)) return { type: 'tagPower' };
    const savingForTag = !!p.tag && p.tag.charge * 2 >= tagPartnerCost(s, rules, me);
    if (canUsePower(s, rules, me, 'superPower') && !savingForTag) powers.push({ type: 'power', which: 'superPower' });
    if (canUsePower(s, rules, me, 'power')) powers.push({ type: 'power', which: 'power' });
    // Without a search: the Super Power when ready, the CO Power only for COs that have no Super.
    if (level.powers === 'super') {
      if (powers[0]?.type === 'power' && powers[0].which === 'superPower') return powers[0];
      if (!p.co.superStars && powers[0]) return powers[0];
    }
  }
  if (powersOnly) return null;
  const c = context(s, rules, level);
  const perUnit = ready.map((u) => ({ u, options: optionsFor(c, u).sort((a, b) => b.score - a.score) }));
  if (level.search && ready.length) {
    // Candidates: the best option of each of the most promising units (which
    // unit acts first matters as much as what it does), plus the runner-up of
    // the best one, and the powers; each is played out to the opponent's turn.
    const ranked = perUnit.filter((x) => x.options.length).sort((a, b) => b.options[0]!.score - a.options[0]!.score);
    const candidates = ranked.slice(0, level.search).map((x) => x.options[0]!.action);
    if (ranked[0]?.options[1]) candidates.push(ranked[0].options[1].action);
    if (level.powers === 'search') candidates.push(...powers);
    const results = candidates
      .map((action, i) => {
        let value = 0;
        for (let k = 0; k < level.samples; k++) value += rollout(s, rules, fogSafe(s, rules, action), i * 7919 + k * 104729 + 1);
        return { action, value: value / level.samples };
      })
      .sort((a, b) => b.value - a.value);
    if (results.length) {
      const slip = results.length > 1 && c.rand() < level.slip;
      return fogSafe(s, rules, results[slip ? 1 : 0]!.action);
    }
  }
  let best: Choice | null = null;
  for (const x of perUnit) {
    const choice = pick(c, x.options);
    if (choice && (!best || choice.score > best.score)) best = choice;
  }
  if (!best && ready[0]) best = { score: 0, action: { type: 'move', unit: ready[0].id, path: [], then: { type: 'wait' } } };
  if (best) return fogSafe(s, rules, best.action);
  for (let i = 0; i < s.tiles.length; i++) {
    const t = s.tiles[i]!;
    if (t.owner !== me) continue;
    const build = bestBuild(c, i % s.width, Math.floor(i / s.width));
    if (build) return build;
  }
  // Front half of a tag power done: the partner takes over with every unit ready.
  if (p.tagHalf === 'front') return { type: 'swap' };
  return { type: 'endTurn' };
}

/** A path into an enemy hidden in fog stops the unit: it can then only wait. */
function fogSafe(s: GameState, rules: Ruleset, a: Action): Action {
  if (a.type !== 'move' || a.then.type === 'wait') return a;
  const u = s.units.find((o) => o.id === a.unit);
  // An unknown unit is left for the engine to refuse.
  return u && walkPath(s, rules, u, a.path).trapped ? { ...a, then: { type: 'wait' } } : a;
}
