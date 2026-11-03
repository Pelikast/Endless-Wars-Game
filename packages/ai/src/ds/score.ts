import { battleSides, captureAmount, firepowerBonus, pickWeapon, resolveBattleWith, sameTeam, shownHp, tileIndex, unitStats, type Ruleset, type Unit, type UnitTypeId } from '@awm/engine';
import { movedTo } from '../options.js';
import { canRepairAt, usableMovement, type Actor, type Simulation, type Turn } from './context.js';
import { signedMod } from './random.js';
import { manhattan } from './range.js';

/**
 * AiAttack_Score (combat/ai_attack_score.c): what an attack is worth, in
 * funds / 10 of HP destroyed on each side with the counterattack, times
 * multipliers for the kind of target. 0 means "do not attack". Like the
 * original, the estimate is one battle with real luck, drawn from the acting
 * unit's stream (random.ts) with the DS divider's signed remainder
 * (Combatant_CalcDamage: `HwMod32(Rng_Next(), luck)`), so a draw can also
 * take luck away.
 */

/** AiAttack_Score's flag bits. */
export const HEAVY_HIT = 1;
export const SAFE = 2;
export const TANK_VALUE = 4;
export const COST_VALUE = 8;
export const NO_CHIP = 16;

/** UnitType_BestBaseDamage: best chart value of either weapon, ammo ignored, no CO. */
export function bestBaseDamage(rules: Ruleset, attacker: UnitTypeId, target: Pick<Unit, 'type' | 'dived'>): number {
  const st = rules.units[attacker];
  if (!st) return 0;
  const column = target.dived && target.type === 'sub' ? 'subDived' : target.dived && target.type === 'stealth' ? 'stealthHidden' : target.type;
  return Math.max(st.primary?.[column] ?? 0, st.secondary?.[column] ?? 0);
}

/** Ai_BestDamage: chart damage with the unit's current firepower, either weapon, ammo ignored. */
export function bestDamage(t: Turn, u: Unit, target: Unit): number {
  return Math.trunc((bestBaseDamage(t.rules, u.type, target) * (100 + firepowerBonus(t.s, t.rules, u))) / 100);
}

const costDiv10 = (rules: Ruleset, type: UnitTypeId) => Math.trunc(unitStats(rules, type).cost / 10);

/**
 * Combat_SimulateBattle from `pos`: both strikes with luck, attacker good and
 * bad then defender good and bad (none for a side dealing no damage). Kept
 * on the actor: some pickers read the last estimate's battle again
 * (MAP_STATE->combatants). Null without a weapon.
 */
function simulate(a: Actor, pos: number, def: Unit): Simulation | null {
  const { s, rules } = a.t;
  const at = movedTo(a.u, pos % s.width, Math.floor(pos / s.width));
  const sides = battleSides(s, rules, at, def);
  a.sim = null;
  if (!sides) return null;
  const luck = (range: number) => signedMod(a.rng.next(), range);
  const r = resolveBattleWith(rules.base, sides.attacker, sides.defender, sides.canCounter, luck, sides.defenderFirst);
  a.sim = { defLost: def.hp - r.defenderHp, attLost: a.u.hp - r.attackerHp };
  return a.sim;
}

/** Unit_CaptureEndsNextTurn: the unit's next capture takes the property. */
export function captureEndsNextTurn(t: Turn, u: Unit): boolean {
  return u.capture > 0 && captureAmount(t.s, u.owner, shownHp(u.hp)) + u.capture >= t.rules.general.capturePoints;
}

/** Unit_IsEnemyTile: owned by a player of another team than the acting player (neutral is not). */
const enemyTile = (t: Turn, idx: number) => {
  const owner = t.s.tiles[idx]!.owner;
  return owner !== null && !sameTeam(t.s, owner, t.me);
};

const armed = (rules: Ruleset, u: Unit) => unitStats(rules, u.type).maxRange > 0;

/** The rejections of step B: 0 when the trade is not the kind the flags ask for. */
function rejected(a: Actor, def: Unit, sim: Simulation, damage: number, flags: number): boolean {
  const { rules } = a.t;
  const survives = sim.defLost < def.hp;
  if (flags & HEAVY_HIT && (!armed(rules, def) || (survives && sim.defLost < 30))) return true;
  if (flags & TANK_VALUE && (!armed(rules, def) || damage < Math.trunc((costDiv10(rules, 'tank') * 60) / 100))) return true;
  const vehicle = a.st.unitClass !== 'foot' && a.u.type !== 'recon';
  if (flags & COST_VALUE && vehicle) {
    if (!armed(rules, def)) return true;
    const ref = costDiv10(rules, a.u.type) >= costDiv10(rules, 'mdTank') ? 'mdTank' : 'tank';
    if (damage < Math.trunc((costDiv10(rules, ref) * 40) / 100) || (survives && sim.defLost < 20)) return true;
    // A Defense army takes no risky trade at all.
    if (a.t.behaviour === 'defense') return true;
  }
  if (flags & NO_CHIP && def.type !== 'sub' && a.t.behaviour !== 'strike') {
    if (survives && sim.defLost < 20) return true;
    if (!armed(rules, def) && unitStats(rules, def.type).unitClass === 'navy') return true;
  }
  return false;
}

/** Step B 10: a chip or a costly trade is worth a quarter (a half against a Megatank); a Strike army does not mind the cost. */
function discounted(a: Actor, def: Unit, sim: Simulation, damage: number): number {
  const survives = sim.defLost < def.hp;
  const costly = sim.attLost >= 70 && a.t.behaviour !== 'strike';
  if (def.type !== 'megatank') {
    if (survives && sim.defLost <= 10) damage >>= 2;
    if (costly) damage >>= 2;
    return damage;
  }
  if (survives && sim.defLost <= 10 && canRepairAt(a.t, def, tileIndex(a.t.s, def.x, def.y))) damage >>= 2;
  if (sim.defLost <= 10 && costly) damage >>= 1;
  return damage;
}

/** An Oozium is shot when the hit kills it, by indirect units and foot soldiers, and by anyone in a Strike army (-1, a refusal, otherwise). */
function oozeScore(a: Actor, def: Unit, sim: Simulation): number {
  if (sim.defLost >= def.hp) return 0xffff;
  return a.st.minRange > 1 || a.st.unitClass === 'foot' || a.t.behaviour === 'strike' ? 1 : 0;
}

/** AiAttack_CountTeamUnitsInReach: own-team units the defender could strike next turn (air counts double). */
function teamUnitsInReach(a: Actor, def: Unit, pos: number): number {
  const { s, rules } = a.t;
  const st = unitStats(rules, def.type);
  const from = tileIndex(s, def.x, def.y);
  const reach = usableMovement(s, rules, def);
  let n = 0;
  for (const o of s.units) {
    if (o.carriedBy !== null || !sameTeam(s, o.owner, a.t.me)) continue;
    const at = o.id === a.u.id ? pos : tileIndex(s, o.x, o.y);
    const d = manhattan(a.t, from, at);
    if (!pickWeapon(rules, def, o)) continue;
    const air = unitStats(rules, o.type).unitClass === 'plane' || unitStats(rules, o.type).unitClass === 'copter';
    if (st.minRange > 1) n += d >= st.minRange && d <= st.maxRange ? 3 : 0;
    else if (d <= reach || o.id === a.u.id) n += air ? 2 : 1;
  }
  return n;
}

/** Step C: the multipliers and bonuses of the kind of target. Returns [damage, mult]. */
function bonuses(a: Actor, def: Unit, sim: Simulation, damage: number): [number, number] {
  const { t } = a;
  const { s, rules } = t;
  const killed = sim.defLost >= def.hp;
  const at = tileIndex(s, def.x, def.y);
  const terrain = s.tiles[at]!.terrain;
  let mult = 1;
  if (killed && canRepairAt(t, def, at)) damage += Math.trunc((costDiv10(rules, def.type) * 20) / 100);
  if (def.type === 'infantry') damage <<= 1;
  else if (def.type === 'mech') damage = (damage * 3) >> 1;
  if (def.capture > 0 && !enemyTile(t, at)) {
    if (terrain === 'hq') mult <<= 3;
    else if (terrain === 'base') mult <<= 2;
    else if (terrain === 'airport' || terrain === 'port' || terrain === 'comTower') mult <<= 1;
    if (captureEndsNextTurn(t, def)) {
      if (killed && def.hp < 50) damage = Math.trunc((damage * 50) / def.hp);
      mult <<= 1;
      if (terrain === 'hq') mult <<= 1;
    }
  }
  const st = unitStats(rules, def.type);
  if (def.type === 'blackBomb') {
    if (killed) {
      if (def.hp < 80) damage = Math.trunc((damage * 80) / def.hp);
      mult <<= 1;
      damage += Math.trunc((costDiv10(rules, def.type) * 50) / 100);
    } else damage >>= 1;
  } else if (st.maxRange === 0) {
    // Unarmed: an empty one is worth a quarter, a loaded one that survives a half.
    if (!def.cargo.length) damage >>= 2;
    else if (!killed) damage >>= 1;
  }
  else if (st.minRange > 1) mult *= 3;
  else mult <<= 1;
  return [damage, mult];
}

/** AiAttack_Score(flags | defender, pos). */
export function attackScore(a: Actor, pos: number, def: Unit, flags = 0): number {
  const { t } = a;
  const { s, rules } = t;
  const sim = simulate(a, pos, def);
  if (!sim) return 0;
  // A level that takes any trade (Easy, level-options.ts) refuses none of them.
  const anyTrade = t.options.anyTrade === true;
  if (flags & SAFE && !anyTrade && (sim.attLost >= 10 || sim.attLost >= a.u.hp)) return 0;
  let loss = Math.trunc((sim.attLost * costDiv10(rules, a.u.type)) / 100);
  let damage = Math.trunc((sim.defLost * costDiv10(rules, def.type)) / 100);
  const at = tileIndex(s, def.x, def.y);
  // HQ emergency: an enemy about to take our HQ is shot whatever the trade.
  const emergency = def.capture > 0 && s.tiles[at]!.terrain === 'hq' && !enemyTile(t, at) && captureEndsNextTurn(t, def);
  if (!emergency) {
    if (!anyTrade && rejected(a, def, sim, damage, flags)) return 0;
    if (def.type === 'oozium') return oozeScore(a, def, sim);
    damage = discounted(a, def, sim, damage);
  }
  if ((a.u.type === 'fighter' && def.type === 'fighter') || (a.u.type === 'bomber' && (def.type === 'cruiser' || def.type === 'antiAir'))) {
    damage += damage >> 1;
    loss >>= 1;
  } else if (def.type === 'megatank') damage <<= 1;
  let mult: number;
  [damage, mult] = bonuses(a, def, sim, damage);
  if (damage * mult - loss * 2 < 0) {
    if (anyTrade || (bestBaseDamage(rules, def.type, a.u) <= 1 && sim.attLost < a.u.hp)) loss = 0;
    else return 0;
  }
  damage += (damage * teamUnitsInReach(a, def, pos)) >> 5;
  if (a.threat.max[pos]! <= 50 && a.threat.sum[pos]! === 0 && !a.u.dived) damage += Math.min(costDiv10(rules, def.type), 800);
  const score = Math.max(0, damage * mult - loss * 2) >>> 3;
  return score > 0xffff ? 0xffff : score || 1;
}
