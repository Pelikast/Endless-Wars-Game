import type { GameEvent } from './game.js';
import type { PlayerIndex, UnitTypeId } from './ids.js';
import { unitStats } from './query.js';
import type { Ruleset } from './rules.js';
import { addInSlot, keepDeadRide } from './slots.js';
import { tileAt, unitById, type GameState, type MapCargo, type MapUnitPlacement, type Unit, type UnitAi } from './state.js';

/**
 * Unit creation, removal and resupply, shared by the actions, the turn start
 * and the scripted events. Internal: only `cargoFits` is public (re-exported
 * by game.ts).
 */

/** Adds a full-HP, fully supplied unit (ids only grow) at the end of `s.units`; on AW1 rules, in its army's slot order. */
export function spawnUnit(s: GameState, rules: Ruleset, type: UnitTypeId, owner: PlayerIndex, x: number, y: number): Unit {
  const st = unitStats(rules, type);
  const u: Unit = {
    id: s.nextUnitId++,
    type,
    owner,
    x,
    y,
    hp: 100,
    fuel: st.fuel,
    ammo: st.ammo,
    done: false,
    dived: false,
    capture: 0,
    cargo: [],
    carriedBy: null,
    paralysed: false,
  };
  if (rules.base === 'aw1') addInSlot(s, u);
  else s.units.push(u);
  return u;
}

/** Can this transport start the game carrying these units? (Engine boarding rules, cargo cannot carry.) */
export function cargoFits(rules: Ruleset, transport: UnitTypeId, cargo: readonly MapCargo[] | undefined): boolean {
  if (!cargo?.length) return true;
  const c = rules.units[transport]?.carries;
  return !!c && cargo.length <= c.capacity && cargo.every((x) => c.types.includes(x.type) && !!rules.units[x.type]);
}

/** Gives a unit its map's HP and computer-player settings (only those the map sets: the others stay absent). */
function applyPlacement(u: Unit, p: MapCargo): void {
  if (p.hp !== undefined) u.hp = p.hp;
  const ai: UnitAi = p;
  if (ai.aiOrder !== undefined) u.aiOrder = ai.aiOrder;
  if (ai.aiTarget) u.aiTarget = { x: ai.aiTarget.x, y: ai.aiTarget.y };
  if (ai.aiRoamsFar !== undefined) u.aiRoamsFar = ai.aiRoamsFar;
  if (p.aiMode !== undefined) u.aiMode = p.aiMode;
}

/** Spawns a placement's cargo inside its transport; false (nothing loaded) when it does not fit. */
function loadCargo(s: GameState, rules: Ruleset, tr: Unit, cargo: readonly MapCargo[] | undefined): boolean {
  if (!cargo?.length) return true;
  if (!cargoFits(rules, tr.type, cargo)) return false;
  for (const c of cargo) {
    const u = spawnUnit(s, rules, c.type, tr.owner, tr.x, tr.y);
    applyPlacement(u, c);
    u.carriedBy = tr.id;
    tr.cargo.push(u.id);
    // AW1's unit lists set the flag byte alone and leave aiReservedPlaces at 0 (CreateUnitsFromList).
    if (rules.base === 'aw1') {
      u.mapCargo = true;
      tr.aiReserved = 0;
    }
  }
  return true;
}

/** Spawns a unit the map places (at the start or by an event) with its cargo; `loaded` is false when the cargo cannot board. */
export function spawnPlacement(s: GameState, rules: Ruleset, p: MapUnitPlacement): { unit: Unit; loaded: boolean } {
  const unit = spawnUnit(s, rules, p.type, p.owner, p.x, p.y);
  applyPlacement(unit, p);
  return { unit, loaded: loadCargo(s, rules, unit, p.cargo) };
}

/**
 * A capture belongs to the unit that makes it: when that unit leaves the property, is destroyed or
 * sees its capture cancelled, the property is back to its full score and the next unit starts over.
 */
export function dropCapture(s: GameState, rules: Ruleset, u: Unit): void {
  if (!u.capture) return;
  tileAt(s, u.x, u.y).capturePoints = rules.general.capturePoints;
  u.capture = 0;
}

/** Takes a unit off the board, its cargo first and its capture dropped; `countLoss` adds them to the owner's units lost. */
export function removeUnit(s: GameState, rules: Ruleset, u: Unit, events: GameEvent[], countLoss: boolean): void {
  for (const c of u.cargo) {
    const cu = unitById(s, c);
    if (cu) removeUnit(s, rules, cu, events, countLoss);
  }
  dropCapture(s, rules, u);
  keepDeadRide(s, u);
  s.units = s.units.filter((x) => x.id !== u.id);
  events.push({ type: 'destroyed', unit: u.id });
  if (countLoss) s.stats.unitsLost[u.owner]!++;
}

/** Refills fuel and ammo. */
export function resupply(rules: Ruleset, u: Unit): void {
  const st = unitStats(rules, u.type);
  u.fuel = st.fuel;
  u.ammo = st.ammo;
}

/** APC and Black Boat supply: every own unit next to `u` (not aboard a transport) is refilled. */
export function supplyAdjacent(s: GameState, rules: Ruleset, u: Unit): void {
  for (const o of s.units) if (o.owner === u.owner && o.carriedBy === null && isAdjacent(u, o.x, o.y)) resupply(rules, o);
}

export function isAdjacent(a: { x: number; y: number }, x: number, y: number): boolean {
  return Math.abs(a.x - x) + Math.abs(a.y - y) === 1;
}

/** Power waves, strikes, heals and blasts skip carried units and Oozium (PowerDamage_HitNextEnemy, PowerDamage_HealNextUnit). */
export function canBeHitByArea(u: Unit): boolean {
  return u.carriedBy === null && u.type !== 'oozium';
}

/** Unit_DamageAtTile: area damage never destroys a unit (it stops at 1 internal HP). */
export function damageNonLethal(u: Unit, damage: number): void {
  u.hp = u.hp < damage + 1 ? 1 : u.hp - damage;
}

/** Tiles a silo's missile reaches around where it falls (DS `Map_AddTileOffset` list 1: a diamond). */
export const MISSILE_RADIUS = 2;

/**
 * Every unit within `radius` tiles of (x, y) loses `damage` internal HP (CO strikes, Black Bomb, missile silo),
 * but those `spared` says to leave; returns the units hit.
 */
export function damageArea(s: GameState, x: number, y: number, radius: number, damage: number, spared?: (u: Unit) => boolean): Unit[] {
  const hit: Unit[] = [];
  for (const u of s.units) {
    if (!canBeHitByArea(u) || Math.abs(u.x - x) + Math.abs(u.y - y) > radius || spared?.(u)) continue;
    damageNonLethal(u, damage);
    hit.push(u);
  }
  return hit;
}
