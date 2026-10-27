import type { GameId } from './ids.js';
import { rollMod, type RngState } from './rng.js';

/**
 * Combat formulas, in the integer arithmetic of the cartridges.
 *
 * HP is internal (0-100); "shown" HP is what the game displays (1-10, rounded
 * up). All divisions truncate, as the games' Div/HwDiv32 do on these
 * non-negative values.
 *
 * Sources (see docs/research/combat.md):
 * - awds: Combatant_CalcDamage, ScaleChartDamage, Combatant_TakeHit,
 *   Combat_StrikeAndCounter in the Dual Strike decompilation (copied in
 *   docs/research/awds/).
 * - aw2: sub_08024C58 / sub_08024DDC / sub_08024E60 in the AW2 decompilation.
 * - aw1: not decompiled to C yet; uses the AW2 formula until checked against
 *   the AW1 disassembly.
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
}

interface Prepared {
  defense: number;
  damage: number;
  damageNoLuck: number;
}

function prepare(game: GameId, c: Combatant, isCounter: boolean, rng: RngState | null): Prepared {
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
    // aw2 (and aw1 for now): terrain first, no cap; firepower and counter
    // bonus summed, then applied once to the raw chart value, no minimum.
    defense = Math.floor((hp * c.terrainDefense10) / 10) + 100 + c.defenseBonus;
    const firepower = 100 + c.firepowerBonus + (isCounter ? c.counterBonus : 0);
    damage = Math.floor((firepower * c.chart) / 100);
  }
  if (damage < 0) damage = 0;
  const damageNoLuck = damage;
  if (damage !== 0 && rng) {
    const good = rollMod(rng, Math.max(1, c.goodLuck));
    const bad = c.badLuck > 0 ? rollMod(rng, c.badLuck) : 0;
    damage = damage + good - bad;
    if (damage < 0) damage = 0;
  }
  return { defense, damage, damageNoLuck };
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
 * before any hit, as the games do. `counter` is null when the defender cannot
 * strike back (indirect, no weapon for that target, out of ammo, attacked by
 * an indirect...).
 */
export function resolveBattle(
  game: GameId,
  attacker: Combatant,
  defender: Combatant,
  canCounter: boolean,
  rng: RngState,
): BattleResult {
  const a = prepare(game, attacker, false, rng);
  const d = canCounter ? prepare(game, defender, true, rng) : null;
  // The side not dealing damage still gets its defense computed.
  const defenderDefense = d ? d.defense : prepare(game, { ...defender, chart: 0 }, true, null).defense;

  const defenderHpLost = hpLost(a.damage, attacker.hp, defenderDefense);
  const defenderHp = Math.max(0, defender.hp - defenderHpLost);
  let attackerHpLost = 0;
  let countered = false;
  if (d && defenderHp > 0 && d.damage >= 0 && defender.chart > 0) {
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
