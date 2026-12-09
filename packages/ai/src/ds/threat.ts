import {
  attackRange,
  canSeeUnit,
  canUsePower,
  canUseTagPower,
  hasSkill,
  moveCost,
  playerAt,
  reachableTiles,
  repairShownHp,
  structureDangerTiles,
  tileIndex,
  unitStats,
  type Unit,
  type UnitTypeId,
} from '@awm/engine';
import { canRepairAt, frontCoIs, usableMovement, type Actor, type Threat, type Turn } from './context.js';
import { attackKind, isAir, isFootType } from './kinds.js';
import { manhattan, neighbours, ringAround } from './range.js';
import { bestBaseDamage } from './score.js';

/**
 * Ai_BuildThreatMaps (ai_threat.c): the danger each tile holds for the acting
 * unit, rebuilt for every unit because it depends on its type. threatMax is
 * the biggest hit a direct enemy can deal there next turn, threatSum the sum
 * of the indirect fire, both in internal HP. Only enemies the team sees
 * count (the original also skips map vision for direct enemies; Endless Wars
 * does not let the computer see through fog).
 */

/** Ai_RatedBaseDamage: chart damage, Fighter on Fighter x1.5, Anti-Air on Fighter x2. */
function ratedDamage(t: Turn, enemy: Unit, actor: Pick<Unit, 'type' | 'dived'>): number {
  const d = bestBaseDamage(t.rules, enemy.type, actor);
  if (actor.type === 'fighter' && enemy.type === 'fighter') return Math.trunc((d * 3) / 2);
  if (actor.type === 'fighter' && enemy.type === 'antiAir') return d * 2;
  return d;
}

/** Ai_EnemyWithinReach: the enemy could get at the actor's reach next turn. */
function withinReach(a: Actor, enemy: Unit): boolean {
  const { s, rules } = a.t;
  const st = unitStats(rules, enemy.type);
  const reach = st.minRange > 1 ? st.maxRange : usableMovement(s, rules, enemy) + 1;
  return manhattan(a.t, tileIndex(s, a.u.x, a.u.y), tileIndex(s, enemy.x, enemy.y)) <= a.usable + reach;
}

/** Tiles a direct enemy can hit next turn: its reach and the ring around it (cached per decision). */
function directFire(t: Turn, enemy: Unit): Set<number> {
  let tiles = t.enemyFire.get(enemy.id);
  if (!tiles) {
    const reach = reachableTiles(t.s, t.rules, enemy).keys();
    tiles = new Set(reach);
    for (const n of ringAround(t, tiles)) tiles.add(n);
    t.enemyFire.set(enemy.id, tiles);
  }
  return tiles;
}

/** Expected damage in internal HP: rated damage scaled by the enemy's HP after its repair (capped). */
function threatOf(t: Turn, enemy: Unit, damage: number): number {
  let hp = enemy.hp;
  if (canRepairAt(t, enemy, tileIndex(t.s, enemy.x, enemy.y))) hp += repairShownHp(t.s, t.rules, enemy.owner) * 10;
  return Math.min(255, Math.trunc((damage * Math.min(100, hp)) / 100));
}

/**
 * Ai_AddOoziumThreat: the tiles next to an enemy Oozium the team sees, those
 * an Oozium can enter (UnitType_CanEnterTerrain: the terrain alone), are
 * deadly: threatSum 255. Every threat map builder calls it for each enemy
 * unit before any other check, so it holds for a paralysed Oozium too,
 * whatever the acting unit, and despite the Assault army's leave of direct
 * attackers.
 */
function addOoziumThreat(t: Turn, threat: Threat, enemy: Unit): void {
  if (enemy.type !== 'oozium') return;
  const moveType = unitStats(t.rules, 'oozium').moveType;
  for (const i of neighbours(t, tileIndex(t.s, enemy.x, enemy.y))) {
    if (moveCost(t.rules, undefined, 'clear', moveType, t.s.tiles[i]!.terrain) > 0) threat.sum[i] = 255;
  }
}

/** Empty threat maps, one entry per tile. */
function noThreat(tiles: number): Threat {
  return { max: new Uint8Array(tiles), sum: new Uint8Array(tiles) };
}

/**
 * The enemy units every threat map builder rates, in unit order: those the team sees, not carried.
 * Each one's Oozium threat is added first (Ai_AddOoziumThreat comes before any other check);
 * paralysed ones threaten nothing else.
 */
function threateningEnemies(t: Turn, threat: Threat): Unit[] {
  const out: Unit[] = [];
  for (const enemy of t.s.units) {
    if (enemy.carriedBy !== null || !canSeeUnit(t.s, t.view.vis, t.view.team, enemy)) continue;
    if (playerAt(t.s, enemy.owner).team === t.view.team) continue;
    addOoziumThreat(t, threat, enemy);
    if (!enemy.paralysed) out.push(enemy);
  }
  return out;
}

/** Ai_AddObjectThreat: the structures' next shots add to threatSum. */
function addStructureThreat(t: Turn, threat: Threat): void {
  for (const [i, damage] of structureDangerTiles(t.s, t.rules, t.view.team)) threat.sum[i] = Math.min(255, threat.sum[i]! + damage);
}

function addIndirect(a: Pick<Actor, 't' | 'threat'>, enemy: Unit, threat: number, ground: Uint8Array | null = null): void {
  const { s, rules } = a.t;
  const st = unitStats(rules, enemy.type);
  for (let y = enemy.y - st.maxRange; y <= enemy.y + st.maxRange; y++) {
    for (let x = enemy.x - st.maxRange; x <= enemy.x + st.maxRange; x++) {
      const d = Math.abs(x - enemy.x) + Math.abs(y - enemy.y);
      if (x < 0 || y < 0 || x >= s.width || y >= s.height || d < st.minRange || d > st.maxRange) continue;
      const i = tileIndex(s, x, y);
      a.threat.sum[i] = Math.min(255, a.threat.sum[i]! + threat);
      if (ground) ground[i] = 1;
    }
  }
}

/**
 * Ai_UnitUsesThreatMaps: no danger at all for a Strike army, a fearless level
 * (Easy, level-options.ts) and during the front half of a tag power; nor for
 * Eagle's units but foot soldiers while his Super (both Supers with a
 * partner) is ready early in the turn, before phase 32 in fog or rain and 27
 * otherwise: Lightning Strike will let them move again. Purchases come after
 * every phase.
 */
function usesThreatMaps(t: Turn, type: UnitTypeId, phase: number): boolean {
  const p = playerAt(t.s, t.me);
  if (t.behaviour === 'strike' || t.options.fearless || p.tagHalf === 'front') return false;
  if (!frontCoIs(t, 'eagle') || isFootType(type) || phase >= (t.fog ? 32 : 27)) return true;
  return !(p.tag ? canUseTagPower(t.s, t.rules, t.me) : canUsePower(t.s, t.rules, t.me, 'superPower'));
}

/**
 * Ai_AddEnemyThreat for every visible enemy unit, then the structures' fire
 * (Ai_AddObjectThreat). An Assault army's direct and unarmed units ignore
 * the enemy's direct attackers. `ground`, when given, marks every tile a
 * land or sea enemy threatens (MapTiles.rangeScratch of the Black Bomb's
 * maps, AiBlackBomb_AddEnemyThreat).
 */
function addEnemyThreat(a: Actor, ground: Uint8Array | null): void {
  const { t, u } = a;
  const { s, rules } = t;
  a.threat = noThreat(s.tiles.length);
  if (!usesThreatMaps(t, u.type, a.phase)) return;
  const actorDirect = a.st.minRange === 1;
  const skipDirect = t.behaviour === 'assault' && a.st.minRange <= 1;
  const counterFirst = actorDirect && hasSkill(s, t.me, 'counterFirst');
  for (const enemy of threateningEnemies(t, a.threat)) {
    const damage = ratedDamage(t, enemy, u);
    if (damage < 25 || !withinReach(a, enemy)) continue;
    const threat = threatOf(t, enemy, damage);
    const covers = ground && !isAir(rules, enemy.type) ? ground : null;
    if (unitStats(rules, enemy.type).minRange > 1) {
      addIndirect(a, enemy, threat, covers);
      continue;
    }
    // A unit that strikes first leaves alone the direct enemies it would crush (CounterFirst).
    if (skipDirect || (counterFirst && bestBaseDamage(rules, u.type, enemy) * u.hp >= 4500)) continue;
    for (const i of directFire(t, enemy)) {
      a.threat.max[i] = Math.max(a.threat.max[i]!, threat);
      if (covers) covers[i] = 1;
    }
  }
  addStructureThreat(t, a.threat);
}

/** Ai_BuildThreatMaps for the acting unit. */
export const buildThreat = (a: Actor) => addEnemyThreat(a, null);

/**
 * Ai_ClearThreatInAntiAirCover: no danger where an own healthy, loaded unit
 * that hurts a Fighter covers the air and no land or sea enemy reaches. A
 * direct unit covers its reach, an indirect one the ring of its range less
 * one; the inner bound comes from the acting unit's type (a quirk of the
 * original, kept).
 */
function clearAntiAirCover(a: Actor, ground: Uint8Array): void {
  const { t } = a;
  const { s, rules } = t;
  const clear = (i: number) => {
    if (ground[i]) return;
    a.threat.max[i] = 0;
    a.threat.sum[i] = 0;
  };
  for (const u of s.units) {
    if (u.owner !== t.me || u.carriedBy !== null || u.hp < 61 || u.ammo === 0 || bestBaseDamage(rules, u.type, FIGHTER) === 0) continue;
    if (attackKind(rules, u.type) === 'direct') {
      for (const i of reachableTiles(s, rules, u).keys()) clear(i);
      continue;
    }
    const range = attackRange(s, rules, u)[1];
    for (let y = Math.max(0, u.y - range - 1); y <= Math.min(s.height - 1, u.y + range - 1); y++) {
      for (let x = Math.max(0, u.x - range - 1); x <= Math.min(s.width - 1, u.x + range - 1); x++) {
        const d = Math.abs(x - u.x) + Math.abs(y - u.y);
        if (d >= a.st.minRange + 1 && d <= range - 1) clear(tileIndex(s, x, y));
      }
    }
  }
}

const FIGHTER = { type: 'fighter', dived: false } as const;

/**
 * The Black Bomb's maps (func_0209b2b0): the enemies' threat, then, unless
 * the army plays Defense, none under its own anti-air cover.
 */
export function buildBombThreat(a: Actor): void {
  const ground = new Uint8Array(a.t.s.tiles.length);
  addEnemyThreat(a, ground);
  if (a.t.behaviour !== 'defense') clearAntiAirCover(a, ground);
}

/** threatMax + 2 x threatSum, the danger every tile picker minimises. */
export const danger = (a: Actor, idx: number) => a.threat.max[idx]! + 2 * a.threat.sum[idx]!;

/** AiTile_IsSafeStop's threat part: both maps under the profile's limits. */
export const underLimits = (a: Actor, idx: number) => a.threat.max[idx]! < a.prof.maxLimit && a.threat.sum[idx]! < a.prof.sumLimit;

/**
 * The threat maps of the purchases, with no acting unit
 * (AiEndActions_BuildThreatMaps against an Anti-Air, Ai_BuildFighterThreatMaps
 * against a Fighter): every enemy the team sees, skipping the direct ones the
 * new unit would crush; direct fire keeps the biggest hit for an Anti-Air and
 * adds up for a Fighter. Black Bombs use the Anti-Air maps
 * (func_0209b2b0 rates against the bomb; not ported).
 */
export function fieldThreat(t: Turn, versus: 'antiAir' | 'fighter'): Threat {
  const { s, rules } = t;
  const a = { t, threat: noThreat(s.tiles.length) };
  // Ai_AddEnemyThreatToFighter asks Ai_UnitUsesThreatMaps; AiEndActions_AddEnemyThreat (Anti-Air) does not.
  if (versus === 'fighter' && !usesThreatMaps(t, 'fighter', Infinity)) return a.threat;
  const counterFirst = hasSkill(s, t.me, 'counterFirst');
  const target = { type: versus, dived: false };
  for (const enemy of threateningEnemies(t, a.threat)) {
    const damage = ratedDamage(t, enemy, target);
    if (damage < 25) continue;
    const direct = unitStats(rules, enemy.type).minRange <= 1;
    const crushed = bestBaseDamage(rules, versus, enemy);
    if (versus === 'fighter' ? crushed >= 50 : direct && crushed >= 50) continue;
    const threat = threatOf(t, enemy, damage);
    if (!direct) {
      addIndirect(a, enemy, threat);
      continue;
    }
    if (versus === 'antiAir' && counterFirst && crushed >= 45) continue;
    for (const i of directFire(t, enemy)) a.threat.max[i] = versus === 'fighter' ? Math.min(255, a.threat.max[i]! + threat) : Math.max(a.threat.max[i]!, threat);
  }
  addStructureThreat(t, a.threat);
  return a.threat;
}
