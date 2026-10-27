import { POWER_BASE_BONUS, selectorValue, type BySelector, type CoModifiers } from './co.js';
import type { Combatant } from './combat.js';
import type { PlayerIndex, UnitTypeId } from './ids.js';
import type { Ruleset, UnitStats } from './rules.js';
import { tileIndex, type GameState, type Unit } from './state.js';

export function unitStats(rules: Ruleset, type: UnitTypeId): UnitStats {
  const s = rules.units[type];
  if (!s) throw new Error(`unit ${type} is not in this ruleset`);
  return s;
}

export function sameTeam(s: GameState, a: PlayerIndex, b: PlayerIndex): boolean {
  return s.players[a]!.team === s.players[b]!.team;
}

/** Day-to-day modifiers plus the active power's, as one list to sum over. */
export function activeModifiers(s: GameState, owner: PlayerIndex): CoModifiers[] {
  const p = s.players[owner]!;
  const co = p.co;
  if (!co) return [];
  const power = p.powerState === 'power' ? co.power : p.powerState === 'superPower' ? co.superPower : undefined;
  if (!power) return [co.d2d];
  return power.replaceD2D ? [power.modifiers] : [co.d2d, power.modifiers];
}

function sumSel(mods: CoModifiers[], pick: (m: CoModifiers) => BySelector | undefined, rules: Ruleset, unit: Unit): number {
  const st = unitStats(rules, unit.type);
  const indirect = st.minRange > 1;
  return mods.reduce((acc, m) => acc + selectorValue(pick(m), unit.type, st.unitClass, indirect), 0);
}

function lastDefined<T>(mods: CoModifiers[], pick: (m: CoModifiers) => T | undefined): T | undefined {
  let v: T | undefined;
  for (const m of mods) {
    const x = pick(m);
    if (x !== undefined) v = x;
  }
  return v;
}

export function movePoints(s: GameState, rules: Ruleset, unit: Unit): number {
  const mods = activeModifiers(s, unit.owner);
  return Math.max(1, unitStats(rules, unit.type).move + sumSel(mods, (m) => m.move, rules, unit));
}

export function attackRange(s: GameState, rules: Ruleset, unit: Unit): [number, number] {
  const st = unitStats(rules, unit.type);
  if (st.minRange <= 1) return [st.minRange, st.maxRange];
  const bonus = sumSel(activeModifiers(s, unit.owner), (m) => m.range, rules, unit);
  return [st.minRange, Math.max(st.minRange, st.maxRange + bonus)];
}

export function visionRange(s: GameState, rules: Ruleset, unit: Unit): number {
  const st = unitStats(rules, unit.type);
  const tile = s.tiles[tileIndex(s, unit.x, unit.y)]!;
  let v = st.vision + sumSel(activeModifiers(s, unit.owner), (m) => m.vision, rules, unit);
  if (st.unitClass === 'foot' && tile.terrain === 'mountain') v += 3;
  if (s.weather === 'rain' && rules.base !== 'aw1') v -= 1;
  return Math.max(1, v);
}

export function unitCost(s: GameState, rules: Ruleset, owner: PlayerIndex, type: UnitTypeId): number {
  const pct = lastDefined(activeModifiers(s, owner), (m) => m.costPercent) ?? 100;
  return Math.floor((unitStats(rules, type).cost * pct) / 100);
}

export function comTowers(s: GameState, owner: PlayerIndex): number {
  return s.tiles.reduce((n, t) => n + (t.terrain === 'comTower' && t.owner === owner ? 1 : 0), 0);
}

/** Which weapon a unit uses on a target, or null if it cannot attack it. */
export function pickWeapon(
  rules: Ruleset,
  attacker: Unit,
  target: Unit,
): { weapon: 'primary' | 'secondary'; chart: number } | null {
  const st = unitStats(rules, attacker.type);
  const column: keyof NonNullable<UnitStats['primary']> =
    target.dived && target.type === 'sub' ? 'subDived' : target.dived && target.type === 'stealth' ? 'stealthHidden' : target.type;
  const primary = st.primary?.[column] ?? 0;
  if (primary > 0 && attacker.ammo > 0) return { weapon: 'primary', chart: primary };
  const secondary = st.secondary?.[column] ?? 0;
  if (secondary > 0) return { weapon: 'secondary', chart: secondary };
  return null;
}

/** Builds one side of a fight from the board, with every CO and terrain modifier applied. */
export function combatantFor(s: GameState, rules: Ruleset, unit: Unit, chart: number): Combatant {
  const st = unitStats(rules, unit.type);
  const mods = activeModifiers(s, unit.owner);
  const p = s.players[unit.owner]!;
  const tile = s.tiles[tileIndex(s, unit.x, unit.y)]!;
  const stars = rules.terrains[tile.terrain]?.defenseStars ?? 0;
  const air = st.unitClass === 'plane' || st.unitClass === 'copter';
  const powerBonus = p.powerState !== 'none' ? POWER_BASE_BONUS[rules.base] : 0;
  const towers = comTowers(s, unit.owner) * 10;

  let starsEff = air ? 0 : stars + mods.reduce((a, m) => a + (m.terrainStarsBonus ?? 0), 0);
  const mult = lastDefined(mods, (m) => m.terrainStarsMultiplier) ?? 1;
  starsEff = Math.max(0, starsEff * mult);

  const firepowerBonus =
    sumSel(mods, (m) => m.firepower, rules, unit) +
    powerBonus +
    towers +
    mods.reduce((a, m) => a + (m.firepowerPerStar ?? 0) * (air ? 0 : stars) + (m.firepowerOnTerrain?.[tile.terrain] ?? 0), 0);

  return {
    hp: unit.hp,
    chart,
    firepowerBonus,
    counterBonus: mods.reduce((a, m) => a + (m.counterBonus ?? 0), 0),
    defenseBonus: sumSel(mods, (m) => m.defense, rules, unit) + powerBonus,
    terrainDefense10: starsEff * 10,
    goodLuck: lastDefined(mods, (m) => m.goodLuck) ?? rules.goodLuck,
    badLuck: lastDefined(mods, (m) => m.badLuck) ?? 0,
  };
}
