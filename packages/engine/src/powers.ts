import { fixesBug } from './bug-fixes.js';
import type { CoBlock, CoDef, PowerState } from './co.js';
import { shownHp } from './combat.js';
import { PROPERTY_TERRAINS, type PlayerIndex, type UnitTypeId } from './ids.js';
import { activeBlock, sameTeam, unitStats } from './query.js';
import type { Ruleset } from './rules.js';
import { playerAt, tileAt, unitAt, type GameState, type Unit } from './state.js';
import { rollMod } from './rng.js';
import { canBeHitByArea, damageArea, damageNonLethal, resupply } from './units.js';

/**
 * CO power meter and power effects.
 *
 * Dual Strike (copowers/ in the decompilation): a star costs
 * 50 * (100 + 20 * uses, at most 200) / 100 charge; a battle gives each side
 * the shown HP its units lost times UnitStats.chargePerHp, plus half of what
 * it made the other side lose. The meter stops at the Super CO Power cost and
 * does not fill while a power is on.
 * AW2 (sub_0804419C, sub_08042C9C, sub_080440E0) counts funds instead:
 * 9000 per star with the same growth, each unit worth its CO-modified cost / 10
 * per shown HP (Kanbei +20 %, Colin -20 %, Hachi -10 %, -50 % in his powers).
 * AW1 (0x0802CED8, 0x0801BF3C, 0x0801BFEC): the CO's cost in funds
 * (CoDef.powerCharge) with the same growth; a battle gives each side its own
 * loss plus a quarter of the other side's, each unit worth (cost / 10) x the
 * owner's chargePercent per shown HP; the meter stops at the cost.
 */

/** PowerStarCharge: each power the CO used makes the next ones dearer, 20 % more a use up to double. */
function usePercent(uses: number): number {
  return uses >= 10 ? 200 : 100 + uses * 20;
}

/** PowerStarCharge: the price of one star. */
function starCharge(rules: Ruleset, uses: number): number {
  return Math.floor((usePercent(uses) * (rules.base === 'awds' ? 50 : 9000)) / 100);
}

function slotCost(rules: Ruleset, co: CoDef | null, uses: number, which: Exclude<PowerState, 'none'>): number {
  if (!co) return 0;
  if (co.powerCharge && which === 'power') {
    const percent = usePercent(uses);
    // Dual Strike counts 50 per star where the GBA games count 9000 funds.
    const charge = rules.base === 'awds' ? Math.floor((co.powerCharge * 50) / 9000) : co.powerCharge;
    return Math.floor((charge * percent) / 100);
  }
  return starCharge(rules, uses) * (which === 'power' ? co.powerStars : co.superStars);
}

export function powerCost(s: GameState, rules: Ruleset, owner: PlayerIndex, which: Exclude<PowerState, 'none'>): number {
  const p = playerAt(s, owner);
  return slotCost(rules, p.co, p.powerUses, which);
}

/** Super CO Power cost of the tag partner (back CO), with its own power uses. */
export function tagPartnerCost(s: GameState, rules: Ruleset, owner: PlayerIndex): number {
  const t = playerAt(s, owner).tag;
  return t ? slotCost(rules, t.co, t.powerUses, 'superPower') : 0;
}

export function canUsePower(s: GameState, rules: Ruleset, owner: PlayerIndex, which: Exclude<PowerState, 'none'>): boolean {
  const p = playerAt(s, owner);
  if (!rules.general.powers || !p.co || p.powerState !== 'none') return false;
  const cost = powerCost(s, rules, owner, which);
  if (cost === 0) return false;
  return p.charge >= cost;
}

/** CanUseTagPower: a back CO, no power on, and both COs' Super CO Power meters full. */
export function canUseTagPower(s: GameState, rules: Ruleset, owner: PlayerIndex): boolean {
  const t = playerAt(s, owner).tag;
  if (!t || !canUsePower(s, rules, owner, 'superPower')) return false;
  const cost = tagPartnerCost(s, rules, owner);
  return cost > 0 && t.charge >= cost;
}

function chargePerHp(s: GameState, rules: Ruleset, unit: Unit): number {
  const st = unitStats(rules, unit.type);
  const base = rules.base === 'awds' && st.chargePerHp ? st.chargePerHp : Math.floor(st.cost / 10);
  const block = activeBlock(s, unit.owner);
  // AW2 has no charge rate of its own: sub_08042C9C reuses the cost offset (CO block +0x14).
  const percent = 100 + ((rules.base === 'aw2' ? block.costPercent : block.chargePercent) ?? 0);
  return Math.floor((base * percent) / 100);
}

/** The meter of a player whose power is locked (`MapDef` players' `powerLocked`): AW1 stores -1 there. */
export const LOCKED_CHARGE = -1;

/**
 * Player_AddPowerCharge: the front CO gets `amount`, a tag partner half of it, each capped at its Super cost.
 * A locked meter stays locked (AW1 0x0801BF3C skips a negative meter).
 */
function addCharge(s: GameState, rules: Ruleset, owner: PlayerIndex, amount: number): void {
  const p = playerAt(s, owner);
  if (!p.co || p.powerState !== 'none' || p.charge < 0) return;
  const scale = (n: number) => Math.floor((n * rules.general.powerChargePercent) / 100);
  const cap = powerCost(s, rules, owner, p.co.superStars ? 'superPower' : 'power');
  p.charge = Math.min(cap, p.charge + scale(amount));
  if (p.tag) {
    const t = p.tag;
    const tagCap = slotCost(rules, t.co, t.powerUses, t.co.superStars ? 'superPower' : 'power');
    t.charge = Math.min(tagCap, t.charge + scale(amount >> 1));
  }
}

/** ActingUnit_StartAttack: charge for both sides after a battle. */
export function addBattleCharge(s: GameState, rules: Ruleset, attacker: Unit, attackerLost: number, defender: Unit, defenderLost: number): void {
  const aLoss = attackerLost * chargePerHp(s, rules, attacker);
  const dLoss = defenderLost * chargePerHp(s, rules, defender);
  const share = rules.base === 'aw1' ? 2 : 1;
  addCharge(s, rules, attacker.owner, aLoss + (dLoss >> share));
  addCharge(s, rules, defender.owner, dLoss + (aLoss >> share));
}

function enemiesOf(s: GameState, owner: PlayerIndex): Unit[] {
  return s.units.filter((u) => canBeHitByArea(u) && !sameTeam(s, u.owner, owner));
}

function heal(u: Unit, hp: number): void {
  u.hp = u.hp > 100 - hp ? 100 : u.hp + hp;
}

/** StartPowerDamage: every enemy loses `damage`, every own unit gains `ownHeal`. */
function wave(s: GameState, owner: PlayerIndex, damage: number, ownHeal: number, halveFuel: boolean, filter?: (u: Unit) => boolean): void {
  for (const u of enemiesOf(s, owner)) {
    if (filter && !filter(u)) continue;
    damageNonLethal(u, damage);
    if (halveFuel) u.fuel = u.fuel >> 1;
  }
  if (ownHeal) for (const u of s.units) if (u.owner === owner && canBeHitByArea(u)) heal(u, ownHeal);
}

function setWeather(s: GameState, w: GameState['weather']): void {
  s.weather = w;
  // Lasts until the caster's next turn.
  s.weatherDaysLeft = s.players.length;
}

/** Creates a unit for the power's owner (Sensei's drops). */
export type Spawn = (type: UnitTypeId, x: number, y: number) => Unit;

export type StrikeMode = 'funds' | 'hp' | 'infantry';

/**
 * Strike_FindBestSite: the radius-2 diamond that hurts the enemy most, minus `ownWeight` times what it
 * would do to own units (`StrikeSiteScore_OwnTimes4` for the CO powers; `OwnTimes2` for Dual Strike's
 * Black Onyx laser, satellite.ts).
 */
export function bestStrikeSite(s: GameState, rules: Ruleset, owner: PlayerIndex, damage: number, mode: StrikeMode, ownWeight = 4): [number, number] | null {
  let best: [number, number] | null = null;
  let bestScore = 0;
  for (let y = 0; y < s.height; y++) {
    for (let x = 0; x < s.width; x++) {
      let score = 0;
      for (const u of s.units) {
        if (!canBeHitByArea(u) || Math.abs(u.x - x) + Math.abs(u.y - y) > 2) continue;
        const lost = Math.min(shownHp(u.hp) - 1, Math.floor(damage / 10));
        let value = mode === 'funds' ? lost * Math.floor(unitStats(rules, u.type).cost / 10) : lost;
        if (mode === 'infantry' && unitStats(rules, u.type).unitClass !== 'foot') value = 0;
        score += sameTeam(s, u.owner, owner) ? -ownWeight * value : value;
      }
      if (score > bestScore) {
        bestScore = score;
        best = [x, y];
      }
    }
  }
  return best;
}

/**
 * AW1's meteor (0x08063308): one of three aims drawn at random, the strike
 * centred on an enemy unit, units at 1 HP or less left out, own units
 * subtracted once. 0: funds (cost / 10 x HP), 1: HP, 2: funds with
 * indirect-fire units counted twice. The centres are the enemies' slots, army
 * by army (PickMeteorTargetByValue 0x0806334C and its two variants): a carried
 * unit is one, on its boarding tile, unless the game has this bug fixed
 * (`phantomCargo`). The sums read the drawn units, which hold none on board.
 */
function aw1MeteorSite(s: GameState, rules: Ruleset, owner: PlayerIndex): [number, number] | null {
  const mode = rollMod(s.rng, 3);
  let best: [number, number] | null = null;
  let bestScore = 0;
  const phantoms = !fixesBug(s, 'phantomCargo');
  for (const c of [...s.units].sort((x, y) => x.owner - y.owner)) {
    if ((!phantoms && c.carriedBy !== null) || sameTeam(s, c.owner, owner)) continue;
    let score = 0;
    for (const u of s.units) {
      if (u.carriedBy !== null || u.hp <= 10 || Math.abs(u.x - c.x) + Math.abs(u.y - c.y) > 2) continue;
      const st = unitStats(rules, u.type);
      const value = mode === 1 ? u.hp : Math.floor(st.cost / 10) * u.hp * (mode === 2 && st.minRange > 1 ? 2 : 1);
      score += sameTeam(s, u.owner, owner) ? -value : value;
    }
    if (score > bestScore) {
      bestScore = score;
      best = [c.x, c.y];
    }
  }
  return best;
}

/** The strike on a chosen site: radius 2; Ex Machina also paralyses the enemy units it hits. */
function strike(s: GameState, x: number, y: number, damage: number, paralyse: boolean, owner: PlayerIndex): void {
  for (const u of damageArea(s, x, y, 2, damage)) if (paralyse && !sameTeam(s, u.owner, owner)) u.paralysed = true;
}

function dropUnits(s: GameState, owner: PlayerIndex, type: UnitTypeId, spawn: Spawn): void {
  for (let y = 0; y < s.height; y++) {
    for (let x = 0; x < s.width; x++) {
      const t = tileAt(s, x, y);
      if (t.terrain !== 'city' || t.owner !== owner) continue;
      if (unitAt(s, x, y)) continue;
      const u = spawn(type, x, y);
      u.hp = 90;
      u.done = true;
    }
  }
}

function unitFilter(affects: string | undefined, rules: Ruleset): (u: Unit) => boolean {
  if (!affects) return () => true;
  if (/Foot/i.test(affects)) return (u) => unitStats(rules, u.type).unitClass === 'foot';
  if (/NonInfantry|AllButFoot/i.test(affects)) return (u) => unitStats(rules, u.type).unitClass !== 'foot';
  return (u) => unitStats(rules, u.type).unitClass !== 'all';
}

/** Applies a power's block when it starts: its firepower and defense, its one-off effect, then its unit bonus. */
export function activateEffects(s: GameState, rules: Ruleset, owner: PlayerIndex, block: CoBlock, spawn: Spawn): void {
  setPowerBonus(s, rules, owner, block);
  runActivation(s, rules, owner, block, spawn);
  if (block.unitBonus) applyUnitBonus(s, rules, owner, block);
}

/**
 * The firepower and defense the power adds to every unit, per its calcBonus. DS PowerDefaultBonus:
 * +10 firepower and defense. AW2's power routine (sub_08044534; sub_08044560 for Colin) sets the
 * defense only: its firepower comes from the CO's unit rows alone.
 */
function setPowerBonus(s: GameState, rules: Ruleset, owner: PlayerIndex, block: CoBlock): void {
  const p = playerAt(s, owner);
  const flat = rules.base === 'aw2' ? 0 : 10;
  switch (block.calcBonus) {
    case 'MoneyMultiplier':
      p.powerFirepower = flat + Math.floor(p.funds / 300);
      p.powerDefense = 10;
      break;
    case 'UrbanMultiplier': {
      const urban = s.tiles.filter((t) => t.owner === owner && PROPERTY_TERRAINS.has(t.terrain)).length;
      p.powerFirepower = flat + urban * 3;
      p.powerDefense = 10;
      break;
    }
    case 'PowerDefaultBonus':
    case undefined:
      p.powerFirepower = block.calcBonus ? flat : 0;
      p.powerDefense = block.calcBonus ? 10 : 0;
      break;
  }
}

/** The power's one-off effect (block.activate): waves, weather, funds, drops and strikes. */
function runActivation(s: GameState, rules: Ruleset, owner: PlayerIndex, block: CoBlock, spawn: Spawn): void {
  const p = playerAt(s, owner);
  switch (block.activate) {
    case 'Blizzard':
      setWeather(s, 'snow');
      break;
    case 'WinterFury':
      wave(s, owner, 20, 0, false);
      setWeather(s, 'snow');
      break;
    case 'Tsunami':
      wave(s, owner, 10, 0, true);
      break;
    case 'TsunamiNoFuel':
      wave(s, owner, 10, 0, false);
      break;
    case 'Typhoon':
      wave(s, owner, 20, 0, true);
      setWeather(s, 'rain');
      break;
    case 'BlackWave':
      wave(s, owner, 10, 10, false);
      break;
    case 'BlackStorm':
      wave(s, owner, 20, 20, false);
      break;
    case 'UrbanBlight':
      wave(s, owner, 30, 0, false, (u) => PROPERTY_TERRAINS.has(tileAt(s, u.x, u.y).terrain));
      break;
    case 'GoldRush':
      p.funds += p.funds >> 1;
      break;
    case 'MarketCrash':
      marketCrash(s, rules, owner, p.funds);
      break;
    case 'CopterCommand':
    case 'AirborneAssault':
      dropUnits(s, owner, block.activate === 'CopterCommand' ? 'infantry' : 'mech', spawn);
      break;
    case 'ExMachina': {
      const site = bestStrikeSite(s, rules, owner, 30, 'funds');
      if (site) strike(s, site[0], site[1], 30, true, owner);
      break;
    }
    case 'CoveringFire':
      for (const mode of ['funds', 'hp', 'infantry'] as const) {
        const site = bestStrikeSite(s, rules, owner, 30, mode);
        if (site) strike(s, site[0], site[1], 30, false, owner);
      }
      break;
    case 'MeteorStrike':
    case 'MeteorStrike4': {
      const damage = block.activate === 'MeteorStrike' ? 80 : 40;
      const site = rules.base === 'aw1' && p.co?.game === 'aw1' ? aw1MeteorSite(s, rules, owner) : bestStrikeSite(s, rules, owner, damage, 'funds');
      if (site) strike(s, site[0], site[1], damage, false, owner);
      break;
    }
  }
}

/** Market Crash: every enemy meter loses funds / 500 percent (all at most) of its CO's largest power cost. */
function marketCrash(s: GameState, rules: Ruleset, owner: PlayerIndex, funds: number): void {
  const percent = Math.min(100, Math.floor(funds / 500));
  for (const e of s.players) {
    if (sameTeam(s, e.index, owner) || !e.co || e.charge < 0) continue;
    const cost = Math.floor((powerCost(s, rules, e.index, e.co.superStars ? 'superPower' : 'power') * percent) / 100);
    e.charge = e.charge < cost ? 0 : e.charge - cost;
  }
}

/** The block's unit bonus (repair, resupply, a second move) on the owner's units it affects; carried units are left out. */
function applyUnitBonus(s: GameState, rules: Ruleset, owner: PlayerIndex, block: CoBlock): void {
  const keep = unitFilter(block.affects, rules);
  for (const u of s.units) {
    if (u.owner !== owner || u.carriedBy !== null || !keep(u)) continue;
    switch (block.unitBonus) {
      case 'UnitRepair2HP':
        u.hp = Math.min(100, u.hp + 20);
        break;
      case 'UnitRepair5HP':
        u.hp = Math.min(100, u.hp + 50);
        break;
      case 'UnitNonInfantryMove':
        if (unitStats(rules, u.type).unitClass !== 'foot') {
          u.done = false;
          u.paralysed = false;
        }
        break;
      case 'UnitResupply':
        resupply(rules, u);
        break;
    }
  }
}
