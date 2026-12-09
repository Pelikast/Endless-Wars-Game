import { playerAt, playerIncome, repairShownHp, shownHp, unitCost, type Action, type UnitTypeId } from '@awm/engine';
import { buildOptions } from '../options.js';
import { canRepairAt, type Threat, type Turn } from './context.js';
import { AIR, enoughForArtillery, enoughGroundIndirects, rateSiteDanger, SEA, sumHp, sumNearbyHp, supplyKind, weighTypes, type Weighing } from './build-rate.js';
import { buyTransport, rateFootDistances, type Ride, type RideContext } from './build-transport.js';
import { attackKind, DS_TYPES, isAir, isFootType, isGround } from './kinds.js';
import { unitProfile } from './profile.js';
import { buildStream, type DsRng } from './random.js';
import { pickAirport, pickBestBalance, pickBlackBombAirport, pickFirst, pickForBuild, pickForFootUnit, pickNearestToProperty, pickPiperunnerSite, pickPort, pickSafeSite } from './site-pick.js';
import { clearMarks, countOwn, NOTHING, ownTeam, rateLandmass, rateSites, REJECTED, SEA_ROUTE, type Site } from './sites.js';
import { scorePiperunnerNeed, subReach } from './build-sea.js';
import { fieldThreat } from './threat.js';

/**
 * The purchases (AiTurn_RunEndActions, ai_end_actions.c): ten steps after
 * every unit has moved, each buying for as long as it can, one unit per
 * factory: anti-air, the answer to a factory under pressure, a Fighter,
 * Cruisers, foot soldiers, transports, then the general pick by score.
 * Endless Wars asks for one purchase at a time with no memory: each call
 * runs the steps from the start on the board as it now stands. The units
 * bought and the money spent are already on it, so the steps that had
 * finished find nothing more; the funds saved for a dear unit and the two
 * checks that may skip that saving (savingTarget, savingSkips) start afresh
 * at each purchase, which the original keeps for the whole turn.
 */

/** AiBuildState and the turn's numbers the steps read. */
interface Purchase extends RideContext, Weighing {
  /** unk_07: own units, the 50-unit cap of the steps. */
  units: number;
  /** unk_0c: funds kept for next turn's repairs. */
  reserve: number;
  income: number;
  saving: number;
  skips: number;
  /** The threat maps the pickers read (the last ones built). */
  threat: Threat;
  rng: DsRng;
}

const domains = (t: Turn): { any: number; own: number; factories: number } => {
  const { s, rules } = t;
  const bit = (terrain: string) => (terrain === 'base' ? 1 : terrain === 'airport' ? AIR : terrain === 'port' ? SEA : 0);
  let any = 0;
  let own = 0;
  for (const tile of s.tiles) {
    any |= bit(tile.terrain);
    if (tile.owner === t.me) own |= bit(tile.terrain);
  }
  const factories = own;
  for (const u of s.units) {
    if (playerAt(s, u.owner).defeated) continue;
    const d = isAir(rules, u.type) ? AIR : rules.units[u.type]?.unitClass === 'navy' ? SEA : 0;
    any |= d;
    if (u.owner === t.me) own |= d;
  }
  return { any, own, factories };
};

/** AiEndActions_Start: the factories, the unit count and the repair reserve (x1.5, at least 1000). */
function start(t: Turn): Purchase & { factories: number } {
  const { s, rules } = t;
  const p = playerAt(s, t.me);
  const b = rateSites(t);
  let reserve = 0;
  let units = 0;
  for (const u of s.units) {
    if (u.owner !== t.me) continue;
    units++;
    // AiUnit_GetRepairValue at today's prices and repair (the original takes the CO nearer its Super, without power).
    if (u.carriedBy === null && u.hp < 91 && canRepairAt(t, u, u.y * s.width + u.x)) {
      reserve += Math.min(repairShownHp(s, rules, t.me), 10 - shownHp(u.hp)) * Math.floor(unitCost(s, rules, t.me, u.type) / 10);
    }
  }
  const d = domains(t);
  const banned = new Set(rules.choice.bannedUnits ?? []);
  return {
    b, any: d.any, own: d.own, factories: d.factories, antiAir: 'none', units, reserve: Math.max(1000, (reserve * 3) >> 1), income: playerIncome(s, rules, p), saving: 0, skips: 2,
    threat: fieldThreat(t, 'antiAir'), rng: buildStream(t.seed, s.stats.unitsBuilt[t.me] ?? 0),
    funds: p.funds, cost: (type) => unitCost(s, rules, t.me, type), available: (type) => !!rules.units[type] && !banned.has(type),
    foot: 0,
  };
}

const canPay = (p: Purchase, type: UnitTypeId) => p.available(type) && p.cost(type) <= p.funds;
const profileAllows = (p: Purchase, type: UnitTypeId) => unitProfile(p.b.t.profile, type).build !== 0;
const ownFoot = (t: Turn) => t.s.units.filter((u) => u.owner === t.me && isFootType(u.type)).length;

/** Step 1 (func_02091eb0): Anti-Air for the first land short of it (gated on the sea domain, as the original). */
function antiAir(p: Purchase): Ride | null {
  if (!(p.own & SEA) || !profileAllows(p, 'antiAir') || !canPay(p, 'antiAir')) return null;
  const site = pickSafeSite(p.b, p.threat);
  return site ? { site, type: 'antiAir' } : null;
}

/**
 * AiSite_ChooseUnitToBuild: the best scored type for a factory under
 * pressure, never a land indirect; a dangerous land or sea type gets one more
 * look that only asks it to cost half the income or half the funds (and,
 * as in the original, every later type then skips the danger test).
 */
function chooseUnitToBuild(p: Purchase, site: Site, scores: Map<UnitTypeId, number>): UnitTypeId | null {
  const { t } = p.b;
  if (site.type === 'port' && p.any & AIR) return null;
  let retried = false;
  for (;;) {
    let type: UnitTypeId | null = null;
    let bestScore = 0;
    for (const c of DS_TYPES) {
      const score = scores.get(c) ?? 0;
      if (bestScore >= score || (attackKind(t.rules, c) === 'indirect' && isGround(t.rules, c))) continue;
      bestScore = score;
      type = c;
    }
    if (!type) return null;
    const air = isAir(t.rules, type);
    const cost = p.cost(type);
    let ok = supplyKind(type) === site.type && cost <= p.funds;
    if (ok && (!retried || air)) {
      if (rateSiteDanger(p.b, site.idx, type) < 90) return type;
      if (!air) {
        retried = true;
        continue;
      }
      ok = false;
    }
    if (ok && (cost <= p.income >> 1 || cost <= p.funds >> 1)) return type;
    scores.set(type, 0);
  }
}

/** Step 2 (AiTurn_TrySiteAction): factories where enemies outnumber the army buy what answers them. */
function siteAction(p: Purchase): Ride | null {
  for (;;) {
    const site = pickBestBalance(p.b);
    if (!site) return null;
    const [own, enemy] = sumNearbyHp(p.b, site.idx);
    const type = chooseUnitToBuild(p, site, weighTypes(p, own, enemy));
    if (type) return { site, type };
    site.kind = NOTHING;
  }
}

/** Step 3 (AiTurn_TryBuildFighter): an airport, no healthy Fighter, an enemy aircraft in sight. */
function fighter(p: Purchase & { factories: number }): Ride | null {
  const { t } = p.b;
  if (!(p.factories & AIR) || !profileAllows(p, 'fighter') || !canPay(p, 'fighter')) return null;
  if (t.s.units.some((u) => u.owner === t.me && u.type === 'fighter' && u.hp >= 50)) return null;
  if (!p.b.at.some((u) => u && !ownTeam(p.b, u) && isAir(t.rules, u.type))) return null;
  p.threat = fieldThreat(t, 'fighter');
  const site = pickAirport(p.b, p.threat);
  return site ? { site, type: 'fighter' } : null;
}

/** Steps 4 and 5 (func_02091c54, AiTurn_TryBuildCruiser): a Cruiser at the port enemy Subs reach most, then at the one they reach soonest. */
function cruiser(p: Purchase & { factories: number }, vsSubs: boolean): Ride | null {
  if (!(p.factories & SEA) || !profileAllows(p, 'cruiser') || !canPay(p, 'cruiser')) return null;
  const reach = subReach(p.b, vsSubs);
  const site = vsSubs
    ? pickPort(p.b, (i) => reach[i]!, (v, best) => v > best, 0, (s) => rateSiteDanger(p.b, s.idx, 'cruiser') < 60)
    : pickPort(p.b, (i) => reach[i]!, (v, best) => v <= best, 126, (s) => rateSiteDanger(p.b, s.idx, 'cruiser') < 40);
  return site ? { site, type: 'cruiser' } : null;
}

/**
 * Step 6 (AiTurn_TryBuildFootUnit): a free soldier for each land that has
 * something to take and no soldier of its own, then soldiers while the
 * player has fewer than the profile's quotas; a Mech by a roll that grows
 * after day 3 (5 % a day, at most 80 %) when two Mechs are affordable.
 */
function footUnit(p: Purchase): Ride | null {
  const { t } = p.b;
  if (!canPay(p, 'infantry')) return null;
  const site = pickForFootUnit(p.b) ?? pickNearestToProperty(p.b, 'base') ?? pickFirst(p.b, 'base');
  if (!site) return null;
  const group = p.b.groups[site.group]!;
  const [near = 0, far = 0] = t.profile.flags;
  if (!group.skipFoot) group.skipFoot = true;
  else if (ownFoot(t) >= near + far) return null;
  const roll = p.rng.next() % 100;
  const mechPct = t.s.day > 3 ? Math.min(80, (t.profile.flags[2] ?? 0) * t.s.day) : 0;
  const mech = roll < mechPct && p.available('mech') && p.funds >= Math.floor(p.cost('mech') / 10) * 20;
  return { site, type: mech ? 'mech' : 'infantry' };
}

/** AiBuild_ShouldSaveFunds: saving pays when next turn's income covers the cost and two Infantry still fit (unsigned, as the original). */
function shouldSave(p: Purchase, cost: number): boolean {
  if (p.saving !== 0) return false;
  if (cost <= (p.income - p.reserve) >>> 0) return false;
  if (cost > (p.income * 2 - p.reserve) >>> 0) return false;
  return cost + Math.floor(p.cost('infantry') / 10) * 20 < (p.funds + p.income - p.reserve) >>> 0;
}

/** AiBuild_WantsBlackBombInstead (profile bit 2): a safe airport, no Black Bomb yet, and already one of the type picked. */
function wantsBlackBomb(p: Purchase, type: UnitTypeId): Site | null {
  const { t } = p.b;
  if (!((t.profile.flags[9] ?? 0) & 2) || !canPay(p, 'blackBomb') || countOwn(t, 'blackBomb') !== 0 || countOwn(t, type) === 0) return null;
  return pickBlackBombAirport(p.b, p.threat);
}

/** AiBuild_WantsPiperunnerInstead (profile bit 1): a base by a pipe that wants one, and more of the type picked than Piperunners. */
function wantsPiperunner(p: Purchase, type: UnitTypeId): Site | null {
  const { t } = p.b;
  if (!((t.profile.flags[9] ?? 0) & 1) || !p.available('piperunner')) return null;
  const site = pickPiperunnerSite(p.b);
  return site && countOwn(t, type) > countOwn(t, 'piperunner') ? site : null;
}

/** The best scored type the landmass of the build base allows (AiTurn_PickUnitToBuild's choice); null when none is left. */
function bestType(p: Purchase, scores: Map<UnitTypeId, number>, land: number): UnitTypeId | null {
  const { t } = p.b;
  const { rules } = t;
  const route = land & SEA_ROUTE;
  const count = land & 0xff;
  let type: UnitTypeId | null = null;
  let bestScore = 0;
  for (const c of DS_TYPES) {
    const score = scores.get(c) ?? 0;
    if (bestScore >= score) continue;
    const ground = isGround(rules, c);
    if (route) {
      if (isFootType(c) && count - 1 >= 5) continue;
    } else if (count !== 0 && ground) {
      // A safe land with no sea route: no direct vehicle, the rest at half score (later type on ties).
      if (attackKind(rules, c) !== 'direct' || isFootType(c) || c === 'antiAir') {
        if (c === 'artillery' || (isFootType(c) && count - 1 >= 5)) continue;
        if (bestScore <= score >> 1) {
          bestScore = score >> 1;
          type = c;
        }
      }
      continue;
    }
    if (c === 'artillery' ? enoughForArtillery(t, land) : attackKind(rules, c) === 'indirect' && ground && enoughGroundIndirects(t, land)) continue;
    type = c;
    bestScore = score;
  }
  return type;
}

/** The factory for a type: airports and ports must rate under 90 of danger, else the next one (AiTurn_PickUnitToBuild). */
function siteFor(p: Purchase, type: UnitTypeId): Site | null {
  const kind = supplyKind(type);
  for (;;) {
    const site = pickForBuild(p.b, kind);
    if (!site || kind === 'base') return site;
    if (rateSiteDanger(p.b, site.idx, type) < 90) {
      clearMarks(p.b, true);
      return site;
    }
    site.kind = REJECTED;
  }
}


/** AiTurn_PickUnitToBuild(allowSaving 1): the best scored type with a factory and the funds, saving for a dear one. */
function pickUnitToBuild(p: Purchase, scores: Map<UnitTypeId, number>): Ride | null {
  const { t } = p.b;
  if (!pickFirst(p.b, null)) return null;
  const base = pickForBuild(p.b, 'base');
  const land = base ? rateLandmass(p.b, base.idx) : 0;
  for (;;) {
    const type = bestType(p, scores, land);
    if (!type) return null;
    const site = siteFor(p, type);
    const cost = p.cost(type);
    let ok = !!site;
    if (ok && cost > p.funds) {
      if (shouldSave(p, cost)) p.saving = cost - (p.income - p.reserve);
      ok = false;
    }
    if (ok && site) {
      const bomb = wantsBlackBomb(p, type);
      if (bomb) return { site: bomb, type: 'blackBomb' };
      const pipe = wantsPiperunner(p, type);
      if (pipe && p.saving !== 0 && p.cost('piperunner') <= p.funds) return { site: pipe, type: 'piperunner' };
      if (pipe && p.saving === 0) {
        const pipeCost = p.cost('piperunner');
        if (pipeCost <= p.funds) return { site: pipe, type: 'piperunner' };
        if (shouldSave(p, pipeCost)) {
          p.saving = pipeCost - (p.income - p.reserve);
          continue;
        }
      }
      if (p.saving !== 0 && p.skips !== 0) {
        p.skips--;
        ok = !(countOwn(t, type) !== 0 && cost > p.funds - p.saving);
      } else ok = cost <= p.funds - p.saving;
      if (ok) return { site, type };
    }
    scores.set(type, 0);
    clearMarks(p.b, true);
  }
}

/** Step 9 (func_02091904): the general pick over the whole map's HP. */
function general(p: Purchase): Ride | null {
  const [own, enemy] = sumHp(p.b);
  return pickUnitToBuild(p, weighTypes(p, own, enemy));
}

/** func_02093720 between two steps: groups and factories free of the last search's marks. */
function endStep(p: Purchase): void {
  for (const g of p.b.groups) g.usedUp = false;
  clearMarks(p.b);
}

/** The next purchase of the turn, or null when the steps are done. */
export function purchase(t: Turn): Action | null {
  const p = start(t);
  const { day } = t.s;
  const firstDay = day === 1 || p.units === 0;
  const plain = t.options.plainBuys;
  const steps: (() => Ride | null)[] = [
    () => (plain ? null : antiAir(p)),
    () => (plain || (day === 1 && p.units === 0) ? null : siteAction(p)),
    () => (plain || firstDay ? null : fighter(p)),
    () => (plain || firstDay ? null : cruiser(p, true)),
    () => (plain || firstDay ? null : cruiser(p, false)),
    () => footUnit(p),
    () => (rateFootDistances(p), null),
    () => {
      if (plain) return null;
      p.foot = ownFoot(t);
      const ride = buyTransport(p);
      if (!ride) scorePiperunnerNeed(p.b);
      return ride;
    },
    () => general(p),
  ];
  for (const step of steps) {
    if (p.units >= 50) return null;
    const ride = step();
    if (ride) {
      const x = ride.site.idx % t.s.width;
      const y = Math.floor(ride.site.idx / t.s.width);
      // A type this game cannot deploy there is skipped (Black Bombs and Piperunners exist in Dual Strike only).
      if (buildOptions(t.s, t.rules, x, y)?.some((o) => o.type === ride.type && o.affordable)) return { type: 'build', x, y, unitType: ride.type };
    }
    endStep(p);
  }
  return null;
}
