import type { GameId } from './ids.js';
import { rollMod, type RngState } from './rng.js';

/**
 * Combat formulas, in the integer arithmetic of the cartridges.
 *
 * HP is internal (0-100); "shown" HP is what the game displays (1-10, rounded
 * up). All divisions truncate, as the games' Div/HwDiv32 do on these
 * non-negative values.
 *
 * Sources (see docs/research/README.md):
 * - awds: Combatant_CalcDamage, ScaleChartDamage, Combatant_TakeHit,
 *   Combat_StrikeAndCounter in the Dual Strike decompilation (copied in
 *   docs/research/awds/).
 * - aw2: sub_08024C58 / sub_08024DDC / sub_08024E60 / sub_08024F20 in the AW2
 *   decompilation (aw2bhr): the chart is first scaled by the CO's unit row
 *   (sub_08043070, at least 1), then by the counter bonus, Lash's terrain
 *   firepower and the army-wide bonus together.
 * - aw1: from the AW1 disassembly (no symbols): base 0x08022BD0, hit
 *   0x0802329C, counter 0x080234A0, forecast 0x08023524. Unlike AW2, the CO's
 *   unit row and army-wide values are two multipliers, the target's
 *   "damage taken" is part of the base, luck is added after the HP scaling,
 *   terrain is a plain percentage, and the counterattack has no luck and
 *   scales with the defender's exact HP.
 */

export function shownHp(hp: number): number {
  return hp <= 0 ? 0 : Math.floor((hp - 1) / 10) + 1;
}

/** One side of a fight, with every modifier already resolved by the caller. */
export interface Combatant {
  /** Internal HP, 1-100. */
  hp: number;
  /** Damage chart value of the weapon used against the other side, in percent. 0: cannot hit. */
  chart: number;
  /** Firepower bonus over 100 from CO, powers, com towers, terrain skills (may be negative). */
  firepowerBonus: number;
  /** Extra firepower applied only on a counterattack (Sonja/Kanbei style). */
  counterBonus: number;
  /** Defense bonus over 100 from CO, powers, com towers (may be negative). */
  defenseBonus: number;
  /** Terrain stars x10 after modifiers (Lash, Koal...). 0 for air units. */
  terrainDefense10: number;
  /** Good luck range: the roll is random % goodLuck, so 10 gives 0-9. At least 1. */
  goodLuck: number;
  /** Bad luck range: subtracts random % badLuck. 0 disables it. */
  badLuck: number;
  /** Fixed luck penalty (AW1 Sonja: random % 25 - 15). */
  luckPenalty?: number;
  /**
   * The army-wide part of firepowerBonus / defenseBonus (CO block, power,
   * towers). AW1 (both) and AW2 (firepower) apply it as a second multiplier
   * after the unit row.
   */
  globalFirepower?: number;
  globalDefense?: number;
  /**
   * The mission's luck lock is on (luck.ts): this side's strike takes no luck and draws none. AW1: base damage +
   * `AW1_LOCKED_LUCK` (0x0802329C); AW2 (games and maps from before 0.3.6 only, the original's flag changes no
   * unit battle): base damage, no +5.
   */
  luckLocked?: boolean;
}

/** What AW1's strike adds to the HP-scaled base damage, in place of the roll, while the lock is on (0x0802329C, the branch at 0x08023468). */
const AW1_LOCKED_LUCK = 5;

/**
 * The same sides for a computer player's estimate in AW2, which rolls luck whatever the flag: the estimate
 * calls sub_08024C58 with argument 1, which never skips the draw (0x08024D46-0x08024D52). Only matters for
 * games and maps from before 0.3.6 (luck.ts). AW1's estimate goes through the lock like a real strike.
 */
export const rollingLuck = (c: Combatant): Combatant => (c.luckLocked ? { ...c, luckLocked: false } : c);

/**
 * HP a pipe seam or map object loses to `attacker`. The target has plain
 * defense 100 (no terrain stars, no CO) and no weapon; the hit is the damage
 * before luck scaled by the attacker's shown HP: DS Combat_CalcDamageToTarget
 * (ActingUnit_AttackObject / ActingUnit_AttackTile subtract damageNoLuck),
 * AW2 sub_080251D8 (sub_08041820 / sub_0804189C subtract it). AW1 has neither
 * seams nor objects; a custom map takes the same no-luck hit.
 */
export function objectHpLost(game: GameId, attacker: Combatant): number {
  const target = { ...attacker, hp: 100, chart: 0, defenseBonus: 0, globalDefense: 0, terrainDefense10: 0 };
  return forecastDamage(game, attacker, target);
}

interface Prepared {
  defense: number;
  damage: number;
  damageNoLuck: number;
}

function prepare(game: GameId, c: Combatant, isCounter: boolean, luck: LuckDraw | null): Prepared {
  const hp = shownHp(c.hp);
  let defense: number;
  let damage: number;
  if (game === 'awds') {
    defense = 100 + c.defenseBonus + Math.floor((c.terrainDefense10 * hp) / 10);
    if (defense >= 200) defense = 200;
    const firepower = 100 + c.firepowerBonus;
    let base = 0;
    if (c.chart > 0) {
      base = Math.floor((c.chart * firepower) / 100);
      if (base <= 0) base = 1;
    }
    damage = Math.floor((base * (100 + (isCounter ? c.counterBonus : 0))) / 100);
  } else {
    // aw2: terrain first, no cap. sub_08043070 scales the chart by the CO's
    // unit row, at least 1; sub_08024C58 then applies the counter bonus and
    // the army-wide part (Lash's terrain, Colin's Power of Money) together,
    // with no minimum.
    defense = Math.floor((hp * c.terrainDefense10) / 10) + 100 + c.defenseBonus;
    const global = c.globalFirepower ?? 0;
    const row = c.chart > 0 ? Math.max(1, Math.floor((c.chart * (100 + c.firepowerBonus - global)) / 100)) : 0;
    damage = Math.floor(((100 + global + (isCounter ? c.counterBonus : 0)) * row) / 100);
  }
  if (damage < 0) damage = 0;
  const damageNoLuck = damage;
  if (damage !== 0 && luck && !c.luckLocked) {
    damage += luckRoll(c, luck);
    if (damage < 0) damage = 0;
  }
  return { defense, damage, damageNoLuck };
}

/**
 * One luck draw in [0, range) for the games' `random % range`. The battle
 * takes it as a function so the computer player's estimate can draw from its
 * own generator (packages/ai/src/ds/random.ts) without touching the game's.
 */
export type LuckDraw = (range: number) => number;

function luckRoll(c: Combatant, luck: LuckDraw): number {
  const good = luck(Math.max(1, c.goodLuck));
  const bad = c.badLuck > 0 ? luck(c.badLuck) : 0;
  return good - bad - (c.luckPenalty ?? 0);
}

const pct = (a: number, b: number) => Math.max(0, Math.trunc((a * b) / 100));

/** AW1 0x08022BD0: chart x unit-row firepower x army firepower x the target's damage taken (row x army). */
function aw1Base(a: Combatant, d: Combatant, isCounter: boolean): number {
  if (a.chart <= 0) return 0;
  const globalFp = a.globalFirepower ?? 0;
  const rowFp = 100 + a.firepowerBonus - globalFp + (isCounter ? a.counterBonus : 0);
  const globalDef = d.globalDefense ?? 0;
  const taken = pct(100 - globalDef, 100 - (d.defenseBonus - globalDef));
  return pct(pct(pct(a.chart, rowFp), 100 + globalFp), taken);
}

/** AW1 terrain: shown HP x stars x10 / 10, in percent of the damage stopped. */
const aw1Terrain = (c: Combatant) => Math.trunc((shownHp(c.hp) * c.terrainDefense10) / 10);

function aw1Battle(attacker: Combatant, defender: Combatant, canCounter: boolean, luck: LuckDraw): BattleResult {
  let damage = Math.trunc((shownHp(attacker.hp) * aw1Base(attacker, defender, false)) / 10);
  if (damage !== 0) damage = Math.max(0, damage + (attacker.luckLocked ? AW1_LOCKED_LUCK : luckRoll(attacker, luck)));
  const defenderHpLost = pct(100 - aw1Terrain(defender), damage);
  const defenderHp = Math.max(0, defender.hp - defenderHpLost);
  let attackerHpLost = 0;
  let countered = false;
  if (canCounter && defenderHp > 0 && defender.chart > 0) {
    countered = true;
    // 0x080234A0: no luck, the defender's exact HP left.
    const counter = pct(defenderHp, aw1Base(defender, attacker, true));
    attackerHpLost = pct(100 - aw1Terrain(attacker), counter);
  }
  return {
    defenderHp,
    attackerHp: Math.max(0, attacker.hp - attackerHpLost),
    defenderHpLost,
    attackerHpLost,
    countered,
  };
}

function hpLost(damage: number, strikerHp: number, targetDefense: number): number {
  const scaled = Math.floor((damage * shownHp(strikerHp)) / 10);
  // (200 - defense) can only go negative in aw2/aw1 with stacked bonuses;
  // a hit never heals.
  return Math.max(0, Math.floor(((200 - targetDefense) * scaled) / 100));
}

export interface BattleResult {
  /** HP the defender has left (0 = destroyed). */
  defenderHp: number;
  /** HP the attacker has left after the counter (0 = destroyed). */
  attackerHp: number;
  defenderHpLost: number;
  attackerHpLost: number;
  /** Whether the defender counterattacked. */
  countered: boolean;
}

/**
 * Resolves one attack and its counterattack. Luck is rolled for both sides
 * before any hit, attacker first, as the games do. `canCounter` is false when
 * the defender cannot strike back (indirect, no usable weapon for that target,
 * attacked from a distance...); a side destroyed by the first strike never
 * strikes back. `defenderFirst` (Sonja's Counter Break) only swaps the order:
 * DS Combat_SimulateBattle and AW2 sub_08024F20 keep the counter bonus on the
 * defender's strike and the luck rolls in the same order.
 */
export function resolveBattle(
  game: GameId,
  attacker: Combatant,
  defender: Combatant,
  canCounter: boolean,
  rng: RngState,
  defenderFirst = false,
): BattleResult {
  return resolveBattleWith(game, attacker, defender, canCounter, (range) => rollMod(rng, range), defenderFirst);
}

/** resolveBattle with the luck drawn from any generator, in the same order (attacker good, bad, defender good, bad). */
export function resolveBattleWith(
  game: GameId,
  attacker: Combatant,
  defender: Combatant,
  canCounter: boolean,
  luck: LuckDraw,
  defenderFirst = false,
): BattleResult {
  if (game === 'aw1') {
    if (!(defenderFirst && canCounter)) return aw1Battle(attacker, defender, canCounter, luck);
    // AW1 has no Counter Break: a mixed ruleset swaps the roles instead.
    const r = aw1Battle(defender, attacker, true, luck);
    return {
      defenderHp: r.attackerHp,
      attackerHp: r.defenderHp,
      defenderHpLost: r.attackerHpLost,
      attackerHpLost: r.defenderHpLost,
      countered: true,
    };
  }
  const a = prepare(game, attacker, false, luck);
  const d = canCounter && defender.chart > 0 ? prepare(game, defender, true, luck) : null;
  // The side not dealing damage still gets its defense computed.
  const defenderDefense = d ? d.defense : prepare(game, { ...defender, chart: 0 }, true, null).defense;

  if (d && defenderFirst) {
    const attackerHpLost = hpLost(d.damage, defender.hp, a.defense);
    const attackerHp = Math.max(0, attacker.hp - attackerHpLost);
    const defenderHpLost = attackerHp > 0 ? hpLost(a.damage, attackerHp, defenderDefense) : 0;
    return { defenderHp: Math.max(0, defender.hp - defenderHpLost), attackerHp, defenderHpLost, attackerHpLost, countered: true };
  }
  const defenderHpLost = hpLost(a.damage, attacker.hp, defenderDefense);
  const defenderHp = Math.max(0, defender.hp - defenderHpLost);
  let attackerHpLost = 0;
  let countered = false;
  if (d && defenderHp > 0) {
    countered = true;
    attackerHpLost = hpLost(d.damage, defenderHp, a.defense);
  }
  return {
    defenderHp,
    attackerHp: Math.max(0, attacker.hp - attackerHpLost),
    defenderHpLost,
    attackerHpLost,
    countered,
  };
}

/**
 * The damage forecast the games show before attacking: no luck, attacker at
 * its current HP. Returned in percent of a full unit (can exceed 100).
 */
export function forecastDamage(game: GameId, attacker: Combatant, defender: Combatant): number {
  if (game === 'aw1') {
    const damage = Math.trunc((shownHp(attacker.hp) * aw1Base(attacker, defender, false)) / 10);
    return Math.min(999, pct(100 - aw1Terrain(defender), damage));
  }
  const a = prepare(game, attacker, false, null);
  const def = prepare(game, { ...defender, chart: 0 }, true, null).defense;
  const hp = shownHp(attacker.hp);
  let shown: number;
  if (game === 'awds') {
    // Combatant_TakeHit: shown hp first, then defense; capped at 999.
    shown = Math.floor((Math.floor((a.damageNoLuck * hp) / 10) * (200 - def)) / 100);
  } else {
    // sub_08024DDC: defense first, then shown hp.
    shown = Math.floor((hp * Math.floor(((200 - def) * a.damageNoLuck) / 100)) / 10);
  }
  return Math.min(999, Math.max(0, shown));
}
