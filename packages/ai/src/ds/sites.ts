import { canSeeUnit, isProperty, sameTeam, unitStats, type Unit } from '@awm/engine';
import { buildOptions } from '../options.js';
import { takeable, type Turn } from './context.js';
import { harmless, isAir, isFootType, isGround, isSea, phantom } from './kinds.js';
import { fillMoves, manhattan, ringAround, WHOLE_MAP } from './range.js';

/**
 * The computer player's factories for the purchases (ai_sites.c): one record
 * per free factory, grouped by the land an infantry walk joins, with the
 * pressure around each (AiSites_BuildGroups, AiSiteGroup_RateSurroundings).
 */

export type SiteType = 'base' | 'airport' | 'port';

/** AiSite.kind: free, used this turn, nothing found there, rejected for the type tried. */
export const FREE = 127;
export const SKIPPED = 0xfd;
export const NOTHING = 0xfe;
export const REJECTED = 0xff;

export interface Site {
  idx: number;
  type: SiteType;
  kind: number;
  group: number;
  /** Enemy units near the factory minus own ones (unitBalance), and the enemies alone. */
  balance: number;
  enemies: number;
  enemyDistance: number;
  /** Infantry walk to the nearest property to take (propertyMoves). */
  propertyMoves: number;
  /** Infantry walk to the nearest own foot soldier (unk_09) and unit waiting for a boat (unk_0a), step 7. */
  nearFoot: number;
  nearWaiting: number;
  /** Piperunner need (AiSite_ScorePiperunnerNeed). */
  score: number;
}

export interface SiteGroup {
  /** +2 per enemy that can hurt, -1 per own armed unit on the land. */
  threat: number;
  /** No free infantry for this land (one is there, an enemy vehicle is, or nothing is left to take). */
  skipFoot: boolean;
  needAntiAir: boolean;
  propertyCount: number;
  /** AiSiteGroup.unk_01: given up by the current search. */
  usedUp: boolean;
  /** unk_03_2: a safe landmass with no sea route; its bases count far from the enemy. */
  safeLand: boolean;
}

/** What the purchases see of the board: units by tile (own team always, enemies when seen). */
export interface Board {
  t: Turn;
  at: (Unit | undefined)[];
  sites: Site[];
  groups: SiteGroup[];
}

export function boardOf(t: Turn): Omit<Board, 'sites' | 'groups'> {
  const { s } = t;
  const at: (Unit | undefined)[] = new Array(s.tiles.length);
  for (const u of s.units) {
    if (u.carriedBy !== null) continue;
    if (sameTeam(s, u.owner, t.me) || canSeeUnit(s, t.view.vis, t.view.team, u)) at[u.y * s.width + u.x] = u;
  }
  return { t, at };
}

export const ownTeam = (b: Pick<Board, 't'>, u: Unit) => sameTeam(b.t.s, u.owner, b.t.me);

/** A flood as `type` from a tile, no unit blocking (RangeMap_FillMoves with arg4 = 0). */
export const fillFrom = (t: Turn, type: Unit['type'], idx: number, cap: number) => fillMoves(t, phantom(t.s.width, type, idx, t.me), idx, cap, false);

/** AiSites_Collect: the free factories the player can deploy from, a city (Hachi) counting as a base. */
function collect(t: Turn): Site[] {
  const { s, rules } = t;
  const out: Site[] = [];
  for (let idx = 0; idx < s.tiles.length; idx++) {
    if (!buildOptions(s, rules, idx % s.width, Math.floor(idx / s.width))) continue;
    const terrain = s.tiles[idx]!.terrain;
    const type: SiteType = terrain === 'airport' ? 'airport' : terrain === 'port' ? 'port' : 'base';
    out.push({ idx, type, kind: FREE, group: -1, balance: 0, enemies: 0, enemyDistance: 0xff, propertyMoves: 0xff, nearFoot: 0xff, nearWaiting: 0xff, score: 0 });
  }
  return out;
}

/** AiSite_UnitCanReach: at a base, land units on the walk and loaded ships; at a port, no land unit; air always. */
function unitCanReach(b: Board, site: Site, u: Unit, walk: Int16Array): boolean {
  const { rules } = b.t;
  const idx = u.y * b.t.s.width + u.x;
  if (site.type === 'base') {
    if (isGround(rules, u.type) && walk[idx]! < 0) return false;
    if (isSea(rules, u.type) && !u.cargo.length) return false;
  }
  return !(site.type === 'port' && isGround(rules, u.type));
}

/** AiSiteGroup_RateSurroundings: distances, balance and counts around each factory of a group. */
function rateSurroundings(b: Board, group: number, walk: Int16Array): void {
  const { t } = b;
  const radius = t.profile.flags[8] ?? 7;
  const mine = b.sites.filter((x) => x.group === group);
  for (let idx = 0; idx < b.at.length; idx++) {
    const u = b.at[idx];
    if (!u || ownTeam(b, u)) continue;
    for (const site of mine) if (unitCanReach(b, site, u, walk)) site.enemyDistance = Math.min(site.enemyDistance, manhattan(t, site.idx, idx));
  }
  for (const site of mine) {
    const tank = fillFrom(t, 'tank', site.idx, radius);
    for (let idx = 0; idx < b.at.length; idx++) {
      const u = b.at[idx];
      if (!u || manhattan(t, site.idx, idx) > radius || !unitCanReach(b, site, u, walk) || harmless(t.rules, u)) continue;
      if (isGround(t.rules, u.type) && tank[idx]! < 0) continue;
      if (ownTeam(b, u)) {
        site.balance--;
        continue;
      }
      site.balance += site.type === 'port' || isFootType(u.type) ? 1 : 2;
      site.enemies++;
    }
    if (site.propertyMoves !== 0xff) continue;
    const inf = fillFrom(t, 'infantry', site.idx, WHOLE_MAP);
    for (let idx = 0; idx < inf.length; idx++) if (inf[idx]! >= 0 && takeable(t, idx)) site.propertyMoves = Math.min(site.propertyMoves, inf[idx]!);
  }
}

/** AiSites_BuildGroups: factories an infantry walk joins form a group; what stands on that land rates it. */
function buildGroups(b: Board): void {
  const { t } = b;
  const { rules } = t;
  for (const site of b.sites) {
    if (site.group !== -1) continue;
    const walk = fillFrom(t, 'infantry', site.idx, WHOLE_MAP);
    const g: SiteGroup = { threat: 0, skipFoot: false, needAntiAir: false, propertyCount: 0, usedUp: false, safeLand: false };
    const id = b.groups.length;
    for (const other of b.sites) if (walk[other.idx]! >= 0) other.group = id;
    let enemyVehicle = false;
    let somethingToTake = false;
    let airCover = false;
    let enemyAir = false;
    for (let idx = 0; idx < walk.length; idx++) {
      if (walk[idx]! < 0) continue;
      const u = b.at[idx];
      if (u && ownTeam(b, u)) {
        if (unitStats(rules, u.type).maxRange !== 0) g.threat--;
        if (isFootType(u.type) && u.hp >= 61) g.skipFoot = true;
        if ((u.type === 'antiAir' || u.type === 'fighter') && u.hp >= 61) airCover = true;
      } else if (u && !harmless(rules, u)) {
        g.threat += 2;
        if (isGround(rules, u.type) && !isFootType(u.type)) enemyVehicle = true;
        if (isAir(rules, u.type) && u.type !== 'tCopter') enemyAir = true;
      }
      if (isProperty(t.s.tiles[idx]!.terrain) && takeable(t, idx)) {
        site.propertyMoves = Math.min(site.propertyMoves, walk[idx]!);
        somethingToTake = true;
        g.propertyCount++;
      }
    }
    if (enemyVehicle || !somethingToTake) g.skipFoot = true;
    g.needAntiAir = enemyAir && !airCover;
    const land = rateLandmass(b, site.idx);
    g.safeLand = !(land & SEA_ROUTE) && (land & 0xff) !== 0;
    b.groups.push(g);
    rateSurroundings(b, id, walk);
  }
}

/** The player's factories this turn, grouped and rated (step 0 of AiTurn_RunEndActions). */
export function rateSites(t: Turn): Board {
  const b: Board = { ...boardOf(t), sites: collect(t), groups: [] };
  buildGroups(b);
  return b;
}

/** AiSites_ClearAllMarks (and AiSites_ClearRejectedMarks with `rejectedOnly`): factories marked by a search are free again. */
export function clearMarks(b: Board, rejectedOnly = false): void {
  for (const site of b.sites) if (rejectedOnly ? site.kind === REJECTED : site.kind >= NOTHING) site.kind = FREE;
}

/** AiProfile_WantsSeaTransport: the profile builds Black Boats or Landers. */
export const wantsSeaTransport = (t: Turn) => ((t.profile.flags[9] ?? 0) & 0xc) !== 0;

/** Ai_CountUnitsOfType: own units of a type, carried ones included. */
export const countOwn = (t: Turn, type: Unit['type']) => t.s.units.filter((u) => u.owner === t.me && u.type === type).length;

/** factoryDomainsOwn & SEA: the player owns a port. */
export const ownsPort = (t: Turn) => t.s.tiles.some((tile) => tile.owner === t.me && tile.terrain === 'port');

/** AiSite_RateLandmass's flag: the land touches a port or shoal a boat could use. */
export const SEA_ROUTE = 0x100;

/**
 * AiSite_RateLandmass: the land a Tank reaches from a factory. 0 when it
 * holds a pipe seam, an enemy base or an enemy vehicle, or an enemy
 * Piperunner is next to it; else 1 when some unit stands on a property to
 * take, else the own foot soldiers there plus 1; SEA_ROUTE when a boat could
 * serve it.
 */
export function rateLandmass(b: Pick<Board, 't' | 'at'>, from: number): number {
  const { t } = b;
  const { s, rules } = t;
  const reach = fillFrom(t, 'tank', from, WHOLE_MAP);
  const inside: number[] = [];
  for (let idx = 0; idx < reach.length; idx++) if (reach[idx]! >= 0) inside.push(idx);
  for (const idx of ringAround(t, inside)) {
    if (s.tiles[idx]!.terrain === 'pipeSeam') return 0;
    const u = b.at[idx];
    if (u && !ownTeam(b, u) && u.type === 'piperunner') return 0;
  }
  let capturable = false;
  let foot = 0;
  let route = false;
  const landers = countOwn(t, 'lander') !== 0;
  for (const idx of inside) {
    const tile = s.tiles[idx]!;
    if (tile.terrain === 'pipeSeam') return 0;
    if (tile.terrain === 'base' && tile.owner !== null && !sameTeam(s, tile.owner, t.me)) return 0;
    if (tile.terrain === 'port' && (landers || wantsSeaTransport(t))) route = true;
    if (tile.terrain === 'shoal' && (landers || (ownsPort(t) && wantsSeaTransport(t)))) route = true;
    const u = b.at[idx];
    if (!u) continue;
    if (takeable(t, idx)) capturable = true;
    if (!ownTeam(b, u)) {
      if (isGround(rules, u.type) && !isFootType(u.type)) return 0;
    } else if (u.owner === t.me && isFootType(u.type)) foot++;
  }
  return (capturable ? 1 : foot + 1) | (route ? SEA_ROUTE : 0);
}
