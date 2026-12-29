import { NO_CO_BLOCK, powerIndex, type CoBlock, type CombatRole, type CoSkill, type StatRow } from './co.js';
import { shownHp, type Combatant } from './combat.js';
import type { PlayerIndex, TerrainId, UnitTypeId } from './ids.js';
import { luckIsLocked } from './luck.js';
import type { ChartRow, Ruleset, UnitStats } from './rules.js';
import { playerAt, tileAt, type GameState, type Player, type Unit } from './state.js';

/**
 * Derived values (firepower, defense, movement, range...) following Dual
 * Strike's co_stats functions (docs/research/awds): a CO's active block, the
 * unit's class row plus its combat-role row (foot units only use the class
 * row), Com Towers, skills and the power's base bonus.
 */

export function unitStats(rules: Ruleset, type: UnitTypeId): UnitStats {
  const s = rules.units[type];
  if (!s) throw new Error(`unit ${type} is not in this ruleset`);
  return s;
}

export function sameTeam(s: GameState, a: PlayerIndex, b: PlayerIndex): boolean {
  return playerAt(s, a).team === playerAt(s, b).team;
}

export function activeBlock(s: GameState, owner: PlayerIndex): CoBlock {
  const p = playerAt(s, owner);
  return p.co ? p.co.blocks[powerIndex(p.powerState)] : NO_CO_BLOCK;
}

/** Player_GetTagFirepower: the pair's firepower bonus while a tag power runs. */
export function tagFirepower(s: GameState, owner: PlayerIndex): number {
  const p = playerAt(s, owner);
  if (!p.tagHalf || !p.co || !p.tag || p.tag.co.game !== p.co.game) return 0;
  return p.co.tag?.firepower?.[p.tag.co.id] ?? 0;
}

/** Player_GetTagStars: 0-3 for the front CO with its partner; each adds 5 good luck. */
function tagStars(s: GameState, owner: PlayerIndex): number {
  const p = playerAt(s, owner);
  if (!p.co || !p.tag || p.tag.co.game !== p.co.game) return 0;
  return p.co.tag?.stars?.[p.tag.co.id] ?? 0;
}

export function hasSkill(s: GameState, owner: PlayerIndex, skill: CoSkill): boolean {
  return activeBlock(s, owner).skills?.includes(skill) ?? false;
}

/** GetUnitCombatClass: what a unit type does in a fight. */
function combatRole(st: UnitStats, type: UnitTypeId): CombatRole {
  if (st.minRange >= 2) return 'indirectCombat';
  if (st.minRange === 1) return 'directCombat';
  if (type === 'blackBomb' || type === 'oozium') return 'explodes';
  return 'transport';
}

function statBonus(s: GameState, rules: Ruleset, owner: PlayerIndex, type: UnitTypeId, key: keyof StatRow): number {
  const st = unitStats(rules, type);
  if (st.unitClass === 'all') return 0;
  const block = activeBlock(s, owner);
  const classRow = block.stats?.[st.unitClass]?.[key] ?? 0;
  if (st.unitClass === 'foot') return classRow;
  return classRow + (block.stats?.[combatRole(st, type)]?.[key] ?? 0);
}

export function movePoints(s: GameState, rules: Ruleset, unit: Unit): number {
  return Math.max(1, unitStats(rules, unit.type).move + statBonus(s, rules, unit.owner, unit.type, 'move'));
}

/** Fuel burnt per movement point (Dual Strike snow: 2, except for Olaf). */
export function fuelRate(s: GameState, rules: Ruleset, owner: PlayerIndex): number {
  const rate = rules.fuelRate[s.weather] ?? 1;
  return rate > 1 && hasSkill(s, owner, 'snowFirepower') ? 1 : rate;
}

export function attackRange(s: GameState, rules: Ruleset, unit: Unit): [number, number] {
  const st = unitStats(rules, unit.type);
  if (st.maxRange < 2) return [st.minRange, st.maxRange];
  let bonus = statBonus(s, rules, unit.owner, unit.type, 'range');
  if (s.weather === 'sandstorm') bonus -= 1;
  if (st.maxRange + bonus < 2) bonus = 2 - st.maxRange;
  return [st.minRange, st.maxRange + bonus];
}

export function visionRange(s: GameState, rules: Ruleset, unit: Unit): number {
  const st = unitStats(rules, unit.type);
  const tile = tileAt(s, unit.x, unit.y);
  let v = st.vision + (activeBlock(s, unit.owner).vision ?? 0);
  if (st.unitClass === 'foot' && tile.terrain === 'mountain') v += 3;
  if (s.weather === 'rain' && rules.base !== 'aw1') v -= 1;
  return Math.max(1, v);
}

export function unitCost(s: GameState, rules: Ruleset, owner: PlayerIndex, type: UnitTypeId): number {
  const pct = 100 + (activeBlock(s, owner).costPercent ?? 0);
  return Math.floor((unitStats(rules, type).cost * pct) / 100);
}

/**
 * Whether `u` may join into `o`: same army and type, neither carrying a unit,
 * and a target showing less than 10 HP. One exception: under AW1 rules a
 * computer army joins a unit showing 10 HP too, because on the cartridge only
 * the player's own join test (0x08024638, used by the destination check and
 * the action menu) refuses it; the join itself (action 9, 0x08026470) and the
 * computer's two joins (0x08065068, 0x080655B8) test no HP.
 */
export function canJoin(s: GameState, rules: Ruleset, u: Unit, o: Unit): boolean {
  if (o.owner !== u.owner || o.type !== u.type || o.cargo.length || u.cargo.length) return false;
  return shownHp(o.hp) < 10 || (rules.base === 'aw1' && playerAt(s, u.owner).ai);
}

/** Capture points taken per action: shown HP times the capture rate. */
export function captureAmount(s: GameState, owner: PlayerIndex, shown: number): number {
  return Math.floor((shown * (100 + (activeBlock(s, owner).captureRate ?? 0))) / 100);
}

/** Shown HP repaired on an owned property each day (2, Rachel 3). */
export function repairShownHp(s: GameState, rules: Ruleset, owner: PlayerIndex): number {
  return Math.max(0, rules.general.repairHp + (activeBlock(s, owner).repair ?? 0));
}

function comTowers(s: GameState, owner: PlayerIndex): number {
  let n = 0;
  for (const t of s.tiles) if (t.terrain === 'comTower' && t.owner === owner) n++;
  return n;
}

/** DoubleTerrainStars: terrain defense x10 of a unit's tile, after star cuts and Lash's doubling. */
export function terrainDefense10(s: GameState, rules: Ruleset, unit: Unit, terrain: TerrainId): number {
  const st = unitStats(rules, unit.type);
  if (st.unitClass === 'plane' || st.unitClass === 'copter') return 0;
  let cut = 0;
  for (const p of s.players) {
    if (p.defeated || sameTeam(s, p.index, unit.owner)) continue;
    cut += activeBlock(s, p.index).terrainStarCut ?? 0;
  }
  let d = (rules.terrains[terrain]?.defenseStars ?? 0) * 10 - cut * 10;
  if (d < 0) return 0;
  if (hasSkill(s, unit.owner, 'doubleTerrain')) d += d;
  d += statBonus(s, rules, unit.owner, unit.type, 'terrain');
  // AW1 0x08022A2C: at most 50 (5 stars).
  if (rules.base === 'aw1' && d > 50) d = 50;
  return Math.max(0, d);
}

/**
 * The weapon rule on the charts alone, for a unit type against a chart column (a unit type, or a
 * dived / hidden / structure column). DS `Combatant_PickWeapon`, AW2 `sub_08024ABC` (AW1 0x08022BD0
 * alike): the primary weapon only when it has ammo (`loaded`) and, scaled by the attacker's firepower
 * (`firepower` over 100, the same for both weapons), deals more damage than the secondary one; a tie
 * keeps the ammo. So a Tank shoots infantry with its machine gun (75) rather than its cannon (35), and
 * a B-Copter uses its missiles only on vehicles. Null: it cannot hit that target.
 */
export function chartWeapon(
  rules: Ruleset,
  attacker: UnitTypeId,
  column: keyof ChartRow,
  loaded: boolean,
  firepower = 0,
): { weapon: 'primary' | 'secondary'; chart: number } | null {
  const st = unitStats(rules, attacker);
  const primary = loaded ? st.primary?.[column] ?? 0 : 0;
  const secondary = st.secondary?.[column] ?? 0;
  const scaled = (chart: number) => Math.floor((chart * (100 + firepower)) / 100);
  if (primary > 0 && (secondary <= 0 || scaled(primary) > scaled(secondary))) return { weapon: 'primary', chart: primary };
  if (secondary > 0) return { weapon: 'secondary', chart: secondary };
  return null;
}

/** Which weapon a unit uses on a target (`chartWeapon`), or null if it cannot attack it. */
export function pickWeapon(
  rules: Ruleset,
  attacker: Unit,
  target: Unit,
  firepower = 0,
): { weapon: 'primary' | 'secondary'; chart: number } | null {
  const column =
    target.dived && target.type === 'sub' ? 'subDived' : target.dived && target.type === 'stealth' ? 'stealthHidden' : target.type;
  return chartWeapon(rules, attacker.type, column, attacker.ammo > 0, firepower);
}

export function firepowerBonus(s: GameState, rules: Ruleset, unit: Unit): number {
  const st = unitStats(rules, unit.type);
  if (st.unitClass === 'all') return 0;
  const p = playerAt(s, unit.owner);
  const block = activeBlock(s, unit.owner);
  const terrain = tileAt(s, unit.x, unit.y).terrain;
  let fp = statBonus(s, rules, unit.owner, unit.type, 'firepower');
  fp += block.towerFirepower * comTowers(s, unit.owner);
  fp += p.powerFirepower + (block.firepower ?? 0);
  fp += tagFirepower(s, unit.owner);
  fp += block.terrainFirepower?.[terrain] ?? 0;
  if (hasSkill(s, unit.owner, 'terrainFirepower')) {
    // Lash: Dual Strike halves the doubled-star value (TerrainFirepower), AW2 uses it whole.
    const d = terrainDefense10(s, rules, unit, terrain);
    fp += rules.base === 'awds' ? d >> 1 : d;
  }
  if (s.weather === 'snow' && hasSkill(s, unit.owner, 'snowFirepower')) fp += 20;
  return fp;
}

export function defenseBonus(s: GameState, rules: Ruleset, unit: Unit, attackerType: UnitTypeId | null): number {
  const st = unitStats(rules, unit.type);
  if (st.unitClass === 'all') return 0;
  const p = playerAt(s, unit.owner);
  const block = activeBlock(s, unit.owner);
  let d = p.powerDefense + (block.defense ?? 0) + statBonus(s, rules, unit.owner, unit.type, 'defense');
  d += (block.towerDefense ?? 0) * comTowers(s, unit.owner);
  if (attackerType && combatRole(unitStats(rules, attackerType), attackerType) === 'indirectCombat') {
    if (hasSkill(s, unit.owner, 'indirectDefense20')) d += 20;
    if (hasSkill(s, unit.owner, 'indirectDefense40')) d += 40;
    if (hasSkill(s, unit.owner, 'indirectDefense80')) d += 80;
  }
  return d;
}

/** Builds one side of a fight from the board, with every CO and terrain modifier applied. */
export function combatantFor(s: GameState, rules: Ruleset, unit: Unit, chart: number, opponentType: UnitTypeId): Combatant {
  const block = activeBlock(s, unit.owner);
  const terrain = tileAt(s, unit.x, unit.y).terrain;
  const fp = firepowerBonus(s, rules, unit);
  const def = defenseBonus(s, rules, unit, opponentType);
  const ooze = unitStats(rules, unit.type).unitClass === 'all';
  return {
    hp: unit.hp,
    chart,
    firepowerBonus: fp,
    counterBonus: block.counter ?? 0,
    defenseBonus: def,
    // Everything but the unit's own row is army-wide (AW1 keeps the two apart).
    globalFirepower: ooze ? 0 : fp - statBonus(s, rules, unit.owner, unit.type, 'firepower'),
    globalDefense: ooze ? 0 : def - statBonus(s, rules, unit.owner, unit.type, 'defense'),
    luckPenalty: rules.general.luck !== undefined ? 0 : block.luckPenalty ?? 0,
    terrainDefense10: terrainDefense10(s, rules, unit, terrain),
    // Custom luck replaces every CO's luck (luck% bonus at most: roll % (luck + 1)).
    goodLuck: rules.general.luck !== undefined ? rules.general.luck + 1 : block.goodLuck + tagStars(s, unit.owner) * 5,
    badLuck: rules.general.luck !== undefined ? 0 : block.badLuck ?? 0,
    ...(luckIsLocked(s, rules) ? { luckLocked: true } : {}),
  };
}

/** Both sides of a unit attack, as the board sets them up before any luck is drawn. */
export interface BattleSides {
  attacker: Combatant;
  defender: Combatant;
  /** Weapons used: the attacker's, and the defender's answer (null: no counterattack). */
  weapon: 'primary' | 'secondary';
  back: 'primary' | 'secondary' | null;
  canCounter: boolean;
  /** Counter Break (Sonja): the defender strikes first. */
  defenderFirst: boolean;
}

/** The sides of `attacker` (already on its firing tile) striking `target`; null when it has no weapon for it. */
export function battleSides(s: GameState, rules: Ruleset, attacker: Unit, target: Unit): BattleSides | null {
  const w = pickWeapon(rules, attacker, target, firepowerBonus(s, rules, attacker));
  if (!w) return null;
  const dist = Math.abs(attacker.x - target.x) + Math.abs(attacker.y - target.y);
  const back = dist === 1 ? pickWeapon(rules, target, attacker, firepowerBonus(s, rules, target)) : null;
  const canCounter = !!back && unitStats(rules, target.type).minRange === 1;
  return {
    attacker: combatantFor(s, rules, attacker, w.chart, target.type),
    defender: combatantFor(s, rules, target, back?.chart ?? 0, attacker.type),
    weapon: w.weapon,
    back: canCounter && back ? back.weapon : null,
    canCounter,
    defenderFirst: hasSkill(s, target.owner, 'counterFirst'),
  };
}

const INCOME_TERRAINS: ReadonlySet<TerrainId> = new Set(['city', 'base', 'airport', 'port', 'hq']);

/** Funds a player earns at the start of a day from its properties. */
export function playerIncome(s: GameState, rules: Ruleset, p: Player): number {
  let total = 0;
  for (const t of s.tiles) {
    if (t.owner !== p.index) continue;
    const base = rules.terrains[t.terrain]?.income ?? (INCOME_TERRAINS.has(t.terrain) ? s.fundsPerProperty : 0);
    if (base > 0) total += base + (hasSkill(s, p.index, 'fundsPerProperty') ? 100 : 0);
  }
  return total;
}
