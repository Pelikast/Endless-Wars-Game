import { playerAt, type Unit } from '@awm/engine';
import { type Threat } from './context.js';
import { neighbours } from './range.js';
import { ownTeam, SKIPPED, type Board, type Site, type SiteType } from './sites.js';

/**
 * The factory pickers of the purchases (ai_site_pick.c). They skip factories
 * used this turn or marked by the current search and those next to an
 * enemy Oozium nobody guards; strict compares, so the first factory in list
 * order wins ties unless noted.
 */

/** AiSite_NearUnguardedOozium (never during the front half of a tag power). */
function nearUnguardedOozium(b: Board, site: Site): boolean {
  const { t } = b;
  if (playerAt(t.s, t.me).tagHalf === 'front') return false;
  return neighbours(t, site.idx).some((n) => {
    const u = b.at[n];
    if (!u || u.type !== 'oozium' || ownTeam(b, u)) return false;
    return !neighbours(t, n).some((m) => {
      const o: Unit | undefined = b.at[m];
      return !!o && ownTeam(b, o);
    });
  });
}

/** A factory a picker may offer: not used, not marked, not by a free Oozium, of the type asked (null: any). */
function open(b: Board, site: Site, type: SiteType | null): boolean {
  return site.kind < SKIPPED && !nearUnguardedOozium(b, site) && (type === null || site.type === type);
}

/** The site with the best key among those `keep` lets through; `better(key, best)` decides a strict win. */
function best(b: Board, keep: (s: Site) => boolean, key: (s: Site) => number, better: (k: number, best: number) => boolean, start: number): Site | null {
  let out: Site | null = null;
  let bestKey = start;
  for (const site of b.sites) {
    if (!keep(site)) continue;
    const k = key(site);
    if (!better(k, bestKey)) continue;
    bestKey = k;
    out = site;
  }
  return out;
}
const more = (k: number, b: number) => k > b;
const less = (k: number, b: number) => k < b;

/** AiSite_PickFirst. */
export const pickFirst = (b: Board, type: SiteType | null) => b.sites.find((s) => open(b, s, type)) ?? null;

/** AiSite_PickMostEnemies(type, group) / AiSite_PickMostEnemiesAnyGroup: at least one enemy near. */
const pickMostEnemies = (b: Board, type: SiteType | null, group?: number) => best(b, (s) => open(b, s, type) && (group === undefined || s.group === group), (s) => s.enemies, more, 0);

/** AiSite_PickNearestToProperty(type, group) / AnyGroup: shortest infantry walk to a property to take. */
export const pickNearestToProperty = (b: Board, type: SiteType | null, group?: number) =>
  best(b, (s) => open(b, s, type) && (group === undefined || s.group === group), (s) => s.propertyMoves, less, 0x7fff);

/** AiSite_PickNearestEnemy(type, group). */
const pickNearestEnemy = (b: Board, type: SiteType | null, group: number) => best(b, (s) => open(b, s, type) && s.group === group, (s) => s.enemyDistance, less, 0x7fff);

/** AiSite_PickNearestFoot / WithProperty: shortest walk to an own foot soldier (step 7). */
export const pickNearestFoot = (b: Board, type: SiteType | null, withProperty = false) =>
  best(b, (s) => open(b, s, type) && (!withProperty || b.groups[s.group]!.propertyCount !== 0), (s) => s.nearFoot, less, 0x7fff);

/** AiSite_PickNearestEnemyPenalized: a base on a safe landmass counts 255 further. */
const pickNearestEnemyPenalized = (b: Board, type: SiteType | null) =>
  best(b, (s) => open(b, s, type), (s) => s.enemyDistance + (s.type === 'base' && b.groups[s.group]!.safeLand ? 255 : 0), less, 0x7fff);

/** AiSite_PickBestBalance: more enemies than own units near it (balance above 0). */
export const pickBestBalance = (b: Board) => best(b, (s) => open(b, s, null), (s) => s.balance, more, 0);

/**
 * AiSite_PickForLander: a port whose nearest foot soldier is no farther
 * than the best waiting unit so far; a tie on the waiting unit's walk keeps
 * a best that had it no nearer than its soldier.
 */
export function pickForLander(b: Board): Site | null {
  let out: Site | null = null;
  let bestValue = 0x7fff;
  let farther = false;
  for (const site of b.sites) {
    if (!open(b, site, 'port') || bestValue < site.nearFoot || (bestValue === site.nearWaiting && farther)) continue;
    bestValue = site.nearWaiting;
    out = site;
    farther = site.nearWaiting >= site.nearFoot;
  }
  return out;
}

/**
 * The group searches (AiSite_PickForFootUnit, AiBuildSlot_PickSafeSite): the
 * first group `match` accepts, then a site in it. On a miss the group is
 * given up and the search starts again from that group's place while the
 * index it hands on restarts at 0 (the original does not reset its
 * pointer); groups past the end of the list are memory the port cannot
 * know, taken as no group.
 */
function searchGroups(b: Board, match: (g: Board['groups'][number]) => boolean, pick: (group: number) => Site | null): Site | null {
  for (const g of b.groups) g.usedUp = false;
  let at = 0;
  for (;;) {
    let found = -1;
    for (let i = 0; i < b.groups.length; i++) {
      const g = b.groups[at + i];
      if (!g) break;
      if (!g.usedUp && match(g)) {
        found = i;
        at += i;
        break;
      }
    }
    if (found < 0) return null;
    const site = pick(found);
    if (site) return site;
    b.groups[at]!.usedUp = true;
  }
}

/** AiSite_PickForFootUnit: the base nearest a property in the first land that wants a soldier. */
export const pickForFootUnit = (b: Board) => searchGroups(b, (g) => !g.skipFoot, (group) => pickNearestToProperty(b, 'base', group));

/** AiBuildSlot_PickSafeSite: for the first land short of anti-air, its base nearest an enemy if it has enemies near, on a tile under 50 of both threats. */
export function pickSafeSite(b: Board, threat: Threat): Site | null {
  return searchGroups(b, (g) => g.needAntiAir, (group) => {
    const site = pickMostEnemies(b, 'base', group) && pickNearestEnemy(b, 'base', group);
    return site && threat.max[site.idx]! < 50 && threat.sum[site.idx]! < 50 ? site : null;
  });
}

/**
 * AiSite_PickInMostThreatenedGroup: the group with the highest threat, its
 * factory with the most enemies near. On a miss the original searches again
 * from past the end of the list (its pointer is not reset): nothing.
 */
function pickInMostThreatenedGroup(b: Board, type: SiteType | null): Site | null {
  let found = -1;
  let threat = 0;
  b.groups.forEach((g, i) => {
    if (threat < g.threat) {
      threat = g.threat;
      found = i;
    }
  });
  return found < 0 ? null : pickMostEnemies(b, type, found);
}

/** AiSite_PickForBuild: the most threatened land (with two or more), the most enemies, the nearest enemy, the first. */
export function pickForBuild(b: Board, type: SiteType | null): Site | null {
  return (b.groups.length >= 2 ? pickInMostThreatenedGroup(b, type) : null) ?? pickMostEnemies(b, type) ?? pickNearestEnemyPenalized(b, type) ?? pickFirst(b, type);
}

/** AiSite_PickBlackBombAirport: an airport with threats adding up to 50 or less, most enemies near, else nearest enemy (no Oozium check). */
export function pickBlackBombAirport(b: Board, threat: Threat): Site | null {
  const keep = (s: Site) => s.kind < SKIPPED && s.type === 'airport' && threat.max[s.idx]! + threat.sum[s.idx]! <= 50;
  return best(b, keep, (s) => s.enemies, more, 0) ?? best(b, keep, (s) => s.enemyDistance, less, 0x7fff);
}

/** AiSite_PickPiperunnerSite: the base with the highest Piperunner need above 0. */
export const pickPiperunnerSite = (b: Board) => best(b, (s) => open(b, s, 'base'), (s) => s.score, more, 0);

/** AiSite_PickAirport (Fighters): both threats under 40; most enemies near, then nearest enemy, later on full ties. */
export function pickAirport(b: Board, threat: Threat): Site | null {
  let out: Site | null = null;
  let count = 0;
  let distance = 0x7fff;
  for (const site of b.sites) {
    if (!open(b, site, 'airport') || threat.max[site.idx]! >= 40 || threat.sum[site.idx]! >= 40) continue;
    if (count > site.enemies || (count === site.enemies && distance < site.enemyDistance)) continue;
    count = site.enemies;
    distance = site.enemyDistance;
    out = site;
  }
  return out;
}

/** The ports a Cruiser is wanted at, by a per-tile value (sub reach) and a danger rating under `limit`. */
export function pickPort(b: Board, value: (idx: number) => number, better: (v: number, best: number) => boolean, start: number, safe: (s: Site) => boolean): Site | null {
  let out: Site | null = null;
  let bestValue = start;
  for (const site of b.sites) {
    if (!open(b, site, 'port')) continue;
    const v = value(site.idx);
    if (!better(v, bestValue) || !safe(site)) continue;
    bestValue = v;
    out = site;
  }
  return out;
}
