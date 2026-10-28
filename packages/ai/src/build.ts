import { sameTeam, tileIndex, unitStats, type Action, type Ruleset, type Unit, type UnitTypeId } from '@awm/engine';
import { buildOptions } from './options.js';
import { capturable, propertyTiles, type Context } from './context.js';
import { distanceField, stranded } from './goals.js';

/** What to deploy on a free factory. */

/** Base chart damage of `a` against `b` with full ammo. */
function chart(rules: Ruleset, a: UnitTypeId, b: UnitTypeId): number {
  const st = rules.units[a];
  if (!st) return 0;
  return Math.max(st.ammo > 0 ? st.primary?.[b] ?? 0 : 0, st.secondary?.[b] ?? 0);
}

/** What deployments weigh besides the factory: the same for every factory of one decision. */
export interface ArmyCounts {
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

export interface Purse {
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
export function bestBuild(c: Context, x: number, y: number): Action | null {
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
