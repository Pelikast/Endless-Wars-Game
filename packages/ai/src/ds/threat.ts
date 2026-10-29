import { canSeeUnit, hasSkill, reachableTiles, repairShownHp, structureDangerTiles, tileIndex, unitStats, type Unit } from '@awm/engine';
import { canRepairAt, usableMovement, type Actor, type Threat, type Turn } from './context.js';
import { manhattan, ringAround } from './range.js';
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

function addIndirect(a: Pick<Actor, 't' | 'threat'>, enemy: Unit, threat: number): void {
  const { s, rules } = a.t;
  const st = unitStats(rules, enemy.type);
  for (let y = enemy.y - st.maxRange; y <= enemy.y + st.maxRange; y++) {
    for (let x = enemy.x - st.maxRange; x <= enemy.x + st.maxRange; x++) {
      const d = Math.abs(x - enemy.x) + Math.abs(y - enemy.y);
      if (x < 0 || y < 0 || x >= s.width || y >= s.height || d < st.minRange || d > st.maxRange) continue;
      const i = tileIndex(s, x, y);
      a.threat.sum[i] = Math.min(255, a.threat.sum[i]! + threat);
    }
  }
}

/**
 * Ai_UnitUsesThreatMaps: a Strike army ignores danger (every map stays empty).
 * The original also skips the maps during the front half of a tag power and
 * for Eagle's non-foot units while his Super is ready early in the turn; not
 * ported yet.
 */
const usesThreatMaps = (t: Turn) => t.behaviour !== 'strike';

/**
 * Ai_AddEnemyThreat for every visible enemy unit, then the structures' fire
 * (Ai_AddObjectThreat). An Assault army's direct and unarmed units ignore
 * the enemy's direct attackers.
 */
export function buildThreat(a: Actor): void {
  const { t, u } = a;
  const { s, rules } = t;
  a.threat = { max: new Uint8Array(s.tiles.length), sum: new Uint8Array(s.tiles.length) };
  if (!usesThreatMaps(t)) return;
  const actorDirect = a.st.minRange === 1;
  const skipDirect = t.behaviour === 'assault' && a.st.minRange <= 1;
  const counterFirst = actorDirect && hasSkill(s, t.me, 'counterFirst');
  for (const enemy of s.units) {
    if (enemy.carriedBy !== null || enemy.paralysed || !canSeeUnit(s, t.view.vis, t.view.team, enemy)) continue;
    if (s.players[enemy.owner]!.team === t.view.team) continue;
    const damage = ratedDamage(t, enemy, u);
    if (damage < 25 || !withinReach(a, enemy)) continue;
    const threat = threatOf(t, enemy, damage);
    if (unitStats(rules, enemy.type).minRange > 1) {
      addIndirect(a, enemy, threat);
      continue;
    }
    // A unit that strikes first leaves alone the direct enemies it would crush (CounterFirst).
    if (skipDirect || (counterFirst && bestBaseDamage(rules, u.type, enemy) * u.hp >= 4500)) continue;
    for (const i of directFire(t, enemy)) a.threat.max[i] = Math.max(a.threat.max[i]!, threat);
  }
  for (const [i, damage] of structureDangerTiles(s, rules, t.view.team)) a.threat.sum[i] = Math.min(255, a.threat.sum[i]! + damage);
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
  const a = { t, threat: { max: new Uint8Array(s.tiles.length), sum: new Uint8Array(s.tiles.length) } };
  // Ai_AddEnemyThreatToFighter asks Ai_UnitUsesThreatMaps; AiEndActions_AddEnemyThreat (Anti-Air) does not.
  if (versus === 'fighter' && !usesThreatMaps(t)) return a.threat;
  const counterFirst = hasSkill(s, t.me, 'counterFirst');
  const target = { type: versus, dived: false };
  for (const enemy of s.units) {
    if (enemy.carriedBy !== null || enemy.paralysed || !canSeeUnit(s, t.view.vis, t.view.team, enemy)) continue;
    if (s.players[enemy.owner]!.team === t.view.team) continue;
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
  for (const [i, damage] of structureDangerTiles(s, rules, t.view.team)) a.threat.sum[i] = Math.min(255, a.threat.sum[i]! + damage);
  return a.threat;
}
