import {
  attackRange,
  canUsePower,
  inBounds,
  isProperty,
  pickWeapon,
  reachableTiles,
  sameTeam,
  shownHp,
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
  destinations,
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
 * It plays fair: it only knows what its team sees in fog. It has no
 * randomness, so the same state always gets the same answer (the engine's
 * luck rolls still make games differ).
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

/** What the AI's team knows, shared by every evaluation during one decision. */
interface Context {
  s: GameState;
  rules: Ruleset;
  me: number;
  view: View;
  enemies: Unit[];
  /** Per visible enemy: tiles it can fire at this turn. */
  threats: { unit: Unit; tiles: Set<number> }[];
}

function context(s: GameState, rules: Ruleset): Context {
  const me = s.current;
  const team = s.players[me]!.team;
  const view: View = { team, vis: visibleTiles(s, rules, team) };
  const enemies = s.units.filter((u) => u.carriedBy === null && !sameTeam(s, u.owner, me) && visibleUnitAt(s, view, u.x, u.y) === u);
  const threats = enemies.map((unit) => ({ unit, tiles: threatTiles(s, rules, unit, reachableTiles(s, rules, unit).keys()) }));
  return { s, rules, me, view, enemies, threats };
}

const cost = (c: Context, u: Unit) => unitStats(c.rules, u.type).cost;

/** Funds the unit could lose standing on tile `idx` (every enemy that can reach it fires once), at most its own value. */
function danger(c: Context, u: Unit, idx: number, ignore?: number): number {
  const x = idx % c.s.width;
  const y = Math.floor(idx / c.s.width);
  const at = movedTo(u, x, y);
  let lost = 0;
  for (const t of c.threats) {
    if (t.unit.id === ignore || !t.tiles.has(idx)) continue;
    const f = forecast(c.s, c.rules, t.unit, t.unit.x, t.unit.y, at);
    if (f) lost += Math.min(f.damage, u.hp);
  }
  return (Math.min(lost, u.hp) / 100) * cost(c, u);
}

/**
 * Move points from every tile to the nearest goal for this unit's movement
 * type (Dijkstra from the goals, units ignored). Infinity: unreachable.
 */
function distanceField(c: Context, u: Unit, goals: number[]): Float64Array {
  const { s } = c;
  const d = new Float64Array(s.width * s.height).fill(Infinity);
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
      const enter = tileMoveCost(s, c.rules, u, x, y);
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

function capturable(c: Context, idx: number): boolean {
  const t = c.s.tiles[idx]!;
  return isProperty(t.terrain) && (t.owner === null || !sameTeam(c.s, t.owner, c.me));
}

/** Where a unit wants to go when it has nothing better to do this turn. */
function goals(c: Context, u: Unit): number[] {
  const { s, rules } = c;
  const st = unitStats(rules, u.type);
  const out: number[] = [];
  // Badly hurt: back to an own property that repairs it.
  if (shownHp(u.hp) <= 3 && !(st.captures && u.capture)) {
    for (let i = 0; i < s.tiles.length; i++) {
      const t = s.tiles[i]!;
      if (t.owner === c.me && st.repairOn.includes(t.terrain)) out.push(i);
    }
    if (out.length) return out;
  }
  if (st.captures) {
    for (let i = 0; i < s.tiles.length; i++) if (capturable(c, i)) out.push(i);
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

function captureScore(c: Context, u: Unit, idx: number): number {
  const t = c.s.tiles[idx]!;
  const value = PROPERTY_VALUE[t.terrain] ?? 2000;
  // Same rate as the engine's captureAmount for a CO-less unit; enough to rank captures.
  const left = t.capturePoints - shownHp(u.hp);
  if (left <= 0) return t.terrain === 'hq' && t.owner !== null ? 1e9 : value * 2;
  return (value * (c.rules.general.capturePoints - left)) / c.rules.general.capturePoints + 800;
}

/** Best thing one unit can do now. */
function bestFor(c: Context, u: Unit): Choice | null {
  const { s, rules } = c;
  const st = unitStats(rules, u.type);
  const { reach, ends } = destinations(s, rules, u, c.view);
  const field = distanceField(c, u, goals(c, u));
  const here = field[tileIndex(s, u.x, u.y)]!;
  const myCost = cost(c, u);
  const fragile = st.minRange > 1 || st.maxRange === 0;
  const dangerWeight = fragile ? 0.9 : 0.4;
  const perPoint = 60 + myCost / 60;
  let best: Choice | null = null;
  const consider = (score: number, idx: number, then: Then) => {
    if (best && score <= best.score) return;
    const path = pathFrom(s, reach, idx);
    best = { score, action: { type: 'move', unit: u.id, path, then } };
  };
  for (const idx of ends) {
    const x = idx % s.width;
    const y = Math.floor(idx / s.width);
    if (visibleUnitAt(s, c.view, x, y, u.id)) continue; // joining and boarding are left to players
    const moved = x !== u.x || y !== u.y;
    const stars = rules.terrains[s.tiles[idx]!.terrain]?.defenseStars ?? 0;
    const air = st.unitClass === 'plane' || st.unitClass === 'copter';
    const cover = air ? 0 : stars * (myCost / 100);
    const risk = danger(c, u, idx);
    // Fire.
    for (const [tx, ty] of attackTargets(s, rules, u, x, y, moved, c.view)) {
      const target = visibleUnitAt(s, c.view, tx, ty, u.id);
      if (!target) continue; // pipe seams: not worth the shells
      const f = forecast(s, rules, u, x, y, target);
      if (!f) continue;
      const dealt = Math.min(f.damage, target.hp);
      const kill = dealt >= target.hp;
      const tCost = cost(c, target);
      let score = (dealt / 100) * tCost * 1.2 + (kill ? tCost * 0.4 : 0);
      if (f.counter !== null) score -= (Math.min(f.counter, u.hp) / 100) * myCost;
      // Stopping a capture matters more than the unit itself, above all one that would finish next turn.
      const prop = s.tiles[tileIndex(s, tx, ty)]!;
      if (target.capture && prop.owner !== null && sameTeam(s, prop.owner, c.me)) {
        const value = PROPERTY_VALUE[prop.terrain] ?? 2000;
        const finishing = shownHp(target.hp) >= prop.capturePoints;
        const stopped = kill || shownHp(target.hp - dealt) < prop.capturePoints;
        score += finishing && stopped ? value * (prop.terrain === 'hq' ? 50 : 1) : value * 0.3;
      }
      score -= risk * dangerWeight * (kill ? 0.6 : 1);
      score += cover * 0.3;
      if (score > 0) consider(score + 1000, idx, { type: 'attack', x: tx, y: ty });
    }
    // Capture.
    if (st.captures && capturable(c, idx)) consider(captureScore(c, u, idx) - risk * 0.3, idx, { type: 'capture' });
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
    consider(progress - risk * dangerWeight + cover, idx, { type: 'wait' });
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

/** What to deploy on a free factory, or null to save the money. */
function bestBuild(c: Context, x: number, y: number): Action | null {
  const { s, rules } = c;
  const options = buildOptions(s, rules, x, y)?.filter((o) => o.affordable);
  if (!options?.length) return null;
  const mine = s.units.filter((u) => u.owner === c.me);
  const capturers = mine.filter((u) => unitStats(rules, u.type).captures).length;
  let toCapture = 0;
  for (let i = 0; i < s.tiles.length; i++) if (capturable(c, i)) toCapture++;
  const foot = options.find((o) => o.type === 'infantry') ?? options.find((o) => unitStats(rules, o.type).captures);
  if (foot && capturers < Math.min(5, Math.ceil(toCapture / 2) + 1)) return { type: 'build', x, y, unitType: foot.type };

  const known = c.enemies.length ? c.enemies.map((e) => e.type) : (['infantry', 'tank', 'artillery'] as UnitTypeId[]);
  const targets = c.enemies.length
    ? c.enemies.map((e) => tileIndex(s, e.x, e.y))
    : s.tiles.flatMap((t, i) => (t.owner !== null && !sameTeam(s, t.owner, c.me) ? [i] : []));
  let best: { type: UnitTypeId; score: number } | null = null;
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
    for (const e of known) {
      const eCost = rules.units[e]?.cost ?? 0;
      offense += (Math.min(100, chart(rules, o.type, e)) / 100) * eCost;
      exposure += (Math.min(100, chart(rules, e, o.type)) / 100) * o.cost;
    }
    const score = (offense - 0.5 * exposure) / Math.sqrt(o.cost) + o.cost / 4000;
    if (!best || score > best.score) best = { type: o.type, score };
  }
  return best && best.score > 0 ? { type: 'build', x, y, unitType: best.type } : null;
}

/**
 * The next action for the player whose turn it is: a power, a unit's move,
 * a deployment, and finally End turn. Call it again after applying each one.
 */
export function nextAiAction(s: GameState, rules: Ruleset): Action {
  const me = s.current;
  const p = s.players[me]!;
  const ready = readyUnits(s);
  // Powers first, so every unit fights with them.
  if (p.co && ready.length === s.units.filter((u) => u.owner === me && u.carriedBy === null).length) {
    if (canUsePower(s, rules, me, 'superPower')) return { type: 'power', which: 'superPower' };
    if (!p.co.superStars && canUsePower(s, rules, me, 'power')) return { type: 'power', which: 'power' };
  }
  const c = context(s, rules);
  let best: Choice | null = null;
  for (const u of ready) {
    const choice = bestFor(c, u);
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
  return { type: 'endTurn' };
}

/** A path into an enemy hidden in fog stops the unit: it can then only wait. */
function fogSafe(s: GameState, rules: Ruleset, a: Action): Action {
  if (a.type !== 'move' || a.then.type === 'wait') return a;
  const u = s.units.find((o) => o.id === a.unit)!;
  return walkPath(s, rules, u, a.path).trapped ? { ...a, then: { type: 'wait' } } : a;
}
