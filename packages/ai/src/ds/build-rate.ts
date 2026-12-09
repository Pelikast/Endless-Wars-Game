import { attackRange, movePoints, playerAt, unitCost, unitStats, type Unit, type UnitTypeId } from '@awm/engine';
import { type Turn } from './context.js';
import { attackKind, DS_TYPES, isAir, isFootType, isGround, isSea, isVehicle, phantom } from './kinds.js';
import { unitProfile } from './profile.js';
import { fillMoves, manhattan, ringAround } from './range.js';
import { bestBaseDamage, bestDamage } from './score.js';
import { countOwn, ownTeam, type Board, type SiteType } from './sites.js';

/**
 * What the purchases weigh (ai_build_pick.c, ai_build_checks.c,
 * ai_build_limits.c): the enemy HP by group of targets left once the army's
 * own fire is counted, each type's worth against them, the danger at a
 * factory, the indirect-unit limits.
 */

/** gUnitSupplyKind: the factory of each type (the Black Boat's "airport" is the original's, harmless: it is never scored). */
export function supplyKind(type: UnitTypeId): SiteType | null {
  const i = DS_TYPES.indexOf(type) + 1;
  if (i === 26) return null;
  if (i <= 11 || i === 14 || i === 15) return 'base';
  return i <= 20 ? 'airport' : 'port';
}

/** AiBuild_GetTargetGroup and gAiTargetGroupType: the groups of enemy HP and the type each is rated against. */
const GROUPS: { members: UnitTypeId[]; rep: UnitTypeId }[] = [
  { members: ['infantry', 'mech'], rep: 'infantry' },
  { members: ['recon', 'apc', 'piperunner', 'artillery', 'rockets', 'missiles'], rep: 'artillery' },
  { members: ['mdTank', 'tank', 'neotank', 'antiAir'], rep: 'mdTank' },
  { members: ['stealth', 'blackBomb', 'fighter', 'bomber'], rep: 'bomber' },
  { members: ['bCopter', 'tCopter'], rep: 'bCopter' },
  { members: ['battleship'], rep: 'battleship' },
  { members: ['cruiser'], rep: 'cruiser' },
  { members: ['blackBoat', 'lander', 'carrier'], rep: 'lander' },
  { members: ['sub'], rep: 'sub' },
];
const TRANSPORTS = 7;

/** AiBuild_PickAntiAir's answer to enemy aircraft (gAiTurnState domains: SEA 4, AIR 2). */
type AntiAir = 'none' | 'aa' | 'cruiser' | 'aaMore' | 'cruiserMore';
export const AIR = 2;
export const SEA = 4;

/** The state the weighing reads (AiBuildState): domains, the anti-air answer, HP by type. */
export interface Weighing {
  b: Board;
  /** gAiTurnState domainsAny / domainsOwn (factories and units). */
  any: number;
  own: number;
  antiAir: AntiAir;
}

/** Ai_BestDamage(type, target): chart damage with the player's firepower, either weapon (`dived` for Ai_BestDamageVsDived). */
function typeDamage(t: Turn, attacker: UnitTypeId, target: UnitTypeId, dived = false): number {
  const u = phantom(t.s.width, attacker, 0, t.me);
  return bestDamage(t, u, { ...phantom(t.s.width, target, 0, t.me), dived });
}

/** AiBuild_ScaleByReach: in eighths of the range span (indirect) or of the movement; Recon half. */
function scaleByReach(t: Turn, score: number, type: UnitTypeId): number {
  const u = phantom(t.s.width, type, 0, t.me);
  const st = unitStats(t.rules, type);
  let out = attackKind(t.rules, type) === 'indirect' ? Math.floor((score * (attackRange(t.s, t.rules, u)[1] + 4 - st.minRange)) / 8) : Math.floor((score * movePoints(t.s, t.rules, u)) / 8);
  if (type === 'recon') out = Math.floor(out / 2);
  return out;
}

/** AiProfile_AllowsBuild: in the game and not banned, never a Piperunner or Oozium, allowed by the profile (and the level's price cap). */
function allowsBuild(t: Turn, type: UnitTypeId): boolean {
  if (!t.rules.units[type] || (t.rules.choice.bannedUnits ?? []).includes(type)) return false;
  if (type === 'piperunner' || type === 'oozium') return false;
  if (unitCost(t.s, t.rules, t.me, type) > (t.options.maxBuyCost ?? Infinity)) return false;
  return unitProfile(t.profile, type).build !== 0;
}

/** AiBuild_RateAttackerVsTarget: a type's worth against one representative target. */
function rateVs(w: Weighing, attacker: UnitTypeId, target: UnitTypeId): number {
  const { t } = w.b;
  const { rules } = t;
  const a = attacker === 'antiAir' && isFootType(target) ? 'tank' : attacker;
  let score: number;
  if (target === 'infantry') score = typeDamage(t, a, target) >> 1;
  else if (target === 'sub') score = (typeDamage(t, a, target) >> 1) + typeDamage(t, a, target, true);
  else score = typeDamage(t, a, target);
  if (isGround(rules, a) && isSea(rules, target)) score >>= 1;
  if (isSea(rules, a) && isSea(rules, target)) score <<= 1;
  if (a === 'sub' && target === 'battleship') score <<= 1;
  if (isAir(rules, target)) {
    score <<= 1;
    if (a === 'fighter') score <<= 1;
    if (a === 'antiAir') {
      if ((w.antiAir === 'cruiser' || w.antiAir === 'cruiserMore') && countOwn(t, 'antiAir')) score >>= 1;
      if (w.antiAir === 'aaMore') score <<= 1;
    }
    if (a === 'cruiser') {
      if ((w.antiAir === 'aa' || w.antiAir === 'aaMore') && countOwn(t, 'cruiser')) score >>= 1;
      if (w.antiAir === 'cruiserMore') score <<= 1;
    }
  }
  return Math.trunc((scaleByReach(t, score, a) * unitProfile(t.profile, a).build) / 100);
}

/** The units of the player's team and of the enemies, carried ones included (enemies only when seen, or their transport is). */
function sides(b: Board): { own: Unit[]; enemy: Unit[] } {
  const { s } = b.t;
  const seen = new Set(b.at.filter((u): u is Unit => !!u).map((u) => u.id));
  const own: Unit[] = [];
  const enemy: Unit[] = [];
  for (const u of s.units) {
    if (playerAt(s, u.owner).defeated) continue;
    if (ownTeam(b, u)) own.push(u);
    else if (seen.has(u.carriedBy ?? u.id)) enemy.push(u);
  }
  return { own, enemy };
}

/**
 * AiBuild_PickAntiAir: Anti-Air or Cruiser against the enemy aircraft (on a
 * tile a Cruiser sails: Cruiser), the team's own taking one off; "more" when
 * the enemy's planes and B-Copters outweigh what the team has against planes.
 */
function pickAntiAir(w: Weighing): AntiAir {
  const { t } = w.b;
  const { rules, s } = t;
  if (!(w.own & SEA)) return 'none';
  let aa = 0;
  let cruiser = 0;
  let airHp = 0;
  const { own, enemy } = sides(w.b);
  for (const u of own) {
    if (u.type === 'antiAir') aa--;
    if (u.type === 'cruiser') cruiser--;
    if (bestBaseDamage(rules, u.type, phantom(s.width, 'bomber', 0, t.me)) > 0) airHp -= u.hp;
  }
  const sails = rules.moveCharts.default?.sea ?? {};
  for (const u of enemy) {
    if (!isAir(rules, u.type)) continue;
    const tile = s.tiles[u.y * s.width + u.x]!;
    if (tile.terrain === 'airport' && tile.owner === u.owner) continue;
    if ((sails[tile.terrain] ?? -1) > 0) cruiser++;
    else aa++;
    if (u.type !== 'tCopter') airHp += u.hp;
  }
  if (aa < 0 && cruiser < 0) return 'none';
  if (aa > cruiser) return airHp > 0 ? 'aaMore' : 'aa';
  if (aa < cruiser) return airHp > 0 ? 'cruiserMore' : 'cruiser';
  return 'none';
}

const decay = (score: number, shift: number, n: number) => {
  let v = score;
  for (let i = 0; i < n; i++) v -= Math.floor(v / 2 ** shift);
  return v;
};

/** Build score per type (gAiBuildScores) for the HP given (AiBuild_WeighUnitTypes). */
export function weighTypes(w: Weighing, ownHp: Map<UnitTypeId, number>, enemyHp: Map<UnitTypeId, number>): Map<UnitTypeId, number> {
  const { t } = w.b;
  w.antiAir = pickAntiAir(w);
  const groupHp = GROUPS.map((g) => g.members.reduce((sum, type) => sum + (enemyHp.get(type) ?? 0), 0));
  if (w.any & SEA && !(w.any & AIR)) groupHp[TRANSPORTS]! *= 2;
  const allowed = DS_TYPES.filter((type) => allowsBuild(t, type));
  for (const attacker of allowed) {
    GROUPS.forEach((g, i) => {
      if (groupHp[i] === 0) return;
      let damage = typeDamage(t, attacker, g.rep, g.rep === 'sub') * (ownHp.get(attacker) ?? 0);
      damage = scaleByReach(t, damage, attacker);
      if (isAir(t.rules, g.rep)) {
        if (attacker === 'antiAir' && (w.antiAir === 'cruiser' || w.antiAir === 'cruiserMore')) damage >>= 1;
        if (attacker === 'cruiser' && (w.antiAir === 'aa' || w.antiAir === 'aaMore')) damage >>= 1;
      }
      groupHp[i]! -= Math.trunc(damage / 100);
    });
  }
  const scores = new Map<UnitTypeId, number>();
  const candidates = allowed.filter((type) => type !== 'antiAir' || w.any & AIR);
  if (groupHp.some((hp) => hp > 0)) {
    for (const c of candidates) {
      const score = GROUPS.reduce((sum, g, i) => sum + (groupHp[i]! > 0 ? rateVs(w, c, g.rep) * groupHp[i]! : 0), 0);
      scores.set(c, decay(score, 3, countOwn(t, c)));
    }
    return scores;
  }
  // Everything is covered: weigh by how far each group is overkilled.
  const least = Math.min(0, ...groupHp);
  if (least !== 0) {
    for (const c of candidates) {
      const score = GROUPS.reduce((sum, g, i) => sum + (groupHp[i] !== 0 ? rateVs(w, c, g.rep) * (groupHp[i]! - (least - 1)) : 0), 0);
      scores.set(c, decay(score, 2, countOwn(t, c)));
    }
    return scores;
  }
  // No enemy HP at all: the dearest type that hurts infantry.
  for (const c of candidates) {
    if (typeDamage(t, c, 'infantry') === 0) continue;
    scores.set(c, decay(Math.floor(unitCost(t.s, t.rules, t.me, c) / 10), 2, countOwn(t, c)));
  }
  return scores;
}

/** AiBuild_SumUnitHp: HP per type over the whole map. */
export function sumHp(b: Board): [Map<UnitTypeId, number>, Map<UnitTypeId, number>] {
  const { own, enemy } = sides(b);
  const add = (m: Map<UnitTypeId, number>, u: Unit) => m.set(u.type, (m.get(u.type) ?? 0) + u.hp);
  const ownHp = new Map<UnitTypeId, number>();
  const enemyHp = new Map<UnitTypeId, number>();
  for (const u of own) add(ownHp, u);
  for (const u of enemy) add(enemyHp, u);
  return [ownHp, enemyHp];
}

/** AiSite_SumNearbyUnitHp: HP per type within the site radius (land units a Tank walk of that radius reaches). */
export function sumNearbyHp(b: Board, site: number): [Map<UnitTypeId, number>, Map<UnitTypeId, number>] {
  const { t } = b;
  const radius = t.profile.flags[8] ?? 7;
  const tank = fillMoves(t, phantom(t.s.width, 'tank', site, t.me), site, radius, false);
  const ownHp = new Map<UnitTypeId, number>();
  const enemyHp = new Map<UnitTypeId, number>();
  for (let idx = 0; idx < b.at.length; idx++) {
    const u = b.at[idx];
    if (!u || manhattan(t, site, idx) > radius || (isGround(t.rules, u.type) && tank[idx]! < 0)) continue;
    const m = ownTeam(b, u) ? ownHp : enemyHp;
    m.set(u.type, (m.get(u.type) ?? 0) + u.hp);
  }
  return [ownHp, enemyHp];
}

/** An enemy's move reach plus the ring it could strike (fill with arg4 = 1, then RangeMap_MarkAdjacentTiles). */
function strikeZone(t: Turn, u: Unit): Set<number> {
  const reach = fillMoves(t, u, u.y * t.s.width + u.x, movePoints(t.s, t.rules, u), true);
  const inside = new Set<number>();
  for (let i = 0; i < reach.length; i++) if (reach[i]! >= 0) inside.add(i);
  for (const i of ringAround(t, inside)) inside.add(i);
  return inside;
}

const hit = (t: Turn, u: Unit, type: UnitTypeId) => Math.trunc((bestBaseDamage(t.rules, u.type, phantom(t.s.width, type, 0, t.me)) * u.hp) / 100);

/**
 * AiBuild_RateSiteDanger: what enemies 1-9 tiles away could deal to a new
 * unit of `type` at `site`; the purchases want less than 90.
 */
export function rateSiteDanger(b: Board, site: number, type: UnitTypeId): number {
  const { t } = b;
  const { rules } = t;
  const air = isAir(rules, type);
  let cover = 0;
  if (air) {
    for (const idx of strikeZone(t, phantom(t.s.width, 'fighter', site, t.me))) {
      const u = b.at[idx];
      if (u && ownTeam(b, u) && u.type === 'fighter') cover += u.hp;
    }
  }
  let total = 0;
  let airMax = 0;
  for (let idx = 0; idx < b.at.length; idx++) {
    const u = b.at[idx];
    const d = manhattan(t, site, idx);
    if (!u || d < 1 || d > 9 || ownTeam(b, u)) continue;
    if (cover < 100 && (u.type === 'fighter' || u.type === 'stealth') && air) {
      if (!strikeZone(t, u).has(site)) continue;
      if (type !== 'fighter' && type !== 'stealth') total += hit(t, u, type);
      else airMax = Math.max(airMax, hit(t, u, type));
      continue;
    }
    if (((air || type === 'blackBoat') && u.type === 'cruiser') || (air && u.type === 'antiAir') || ((type === 'battleship' || type === 'carrier') && u.type === 'sub')) {
      if (!strikeZone(t, u).has(site)) continue;
      let damage = hit(t, u, type);
      if ((type === 'bomber' || type === 'stealth') && u.type === 'antiAir') damage >>= 1;
      total += damage;
      continue;
    }
    const range = attackRange(t.s, rules, u)[1];
    if (range <= 1 || range < d || unitStats(rules, u.type).minRange > d) continue;
    total += hit(t, u, type);
  }
  return total + airMax;
}

/** Own direct and indirect land vehicles (tires and treads). */
function vehicles(t: Turn): [number, number] {
  let direct = 0;
  let indirect = 0;
  for (const u of t.s.units) {
    if (u.owner !== t.me || !isVehicle(t.rules, u.type)) continue;
    const k = attackKind(t.rules, u.type);
    if (k === 'direct') direct++;
    if (k === 'indirect') indirect++;
  }
  return [direct, indirect];
}

/** GetCoRangeBonus(Artillery) > 0: the front CO gives Artillery extra range. */
const artilleryReach = (t: Turn) => attackRange(t.s, t.rules, phantom(t.s.width, 'artillery', 0, t.me))[1] > unitStats(t.rules, 'artillery').maxRange;

/** AiBuild_HasEnoughIndirectsForArtillery: one indirect per three directs (one more direct counted for a range CO on open land). */
export function enoughForArtillery(t: Turn, land: number): boolean {
  let [direct, indirect] = vehicles(t);
  if (land === 0 && artilleryReach(t)) direct++;
  return direct <= indirect * 3;
}

/** AiBuild_HasEnoughGroundIndirects: half as many indirects as directs (as many for a range CO on open land). */
export function enoughGroundIndirects(t: Turn, land: number): boolean {
  const [direct, indirect] = vehicles(t);
  if (land === 0 && artilleryReach(t)) return indirect !== 0 && direct <= indirect;
  return direct <= indirect * 2;
}
