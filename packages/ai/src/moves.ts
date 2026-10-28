import {
  forecastStructureDamage,
  sameTeam,
  shownHp,
  standingStructures,
  structureAt,
  tileIndex,
  unitStats,
  walkPath,
  type Action,
  type GameState,
  type Reach,
  type Ruleset,
  type Then,
  type Unit,
} from '@awm/engine';
import {
  adjacentAllies,
  attackTargets,
  canBoard,
  canJoin,
  destinations,
  dist,
  dropTiles,
  forecast,
  movedTo,
  visibleUnitAt,
} from './options.js';
import { capturable, cost, danger, PROPERTY_VALUE, type Context } from './context.js';
import { distanceField, goals } from './goals.js';

/** Every option of one unit, scored in funds-like points, and the pick among them. */

export interface Choice {
  score: number;
  action: Action;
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
export function optionsFor(c: Context, u: Unit): Choice[] {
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
export function pick(c: Context, options: Choice[]): Choice | null {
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

/** A path into an enemy hidden in fog stops the unit: it can then only wait. */
export function fogSafe(s: GameState, rules: Ruleset, a: Action): Action {
  if (a.type !== 'move' || a.then.type === 'wait') return a;
  const u = s.units.find((o) => o.id === a.unit);
  // An unknown unit is left for the engine to refuse.
  return u && walkPath(s, rules, u, a.path).trapped ? { ...a, then: { type: 'wait' } } : a;
}
