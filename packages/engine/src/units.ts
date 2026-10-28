import type { GameEvent } from './game.js';
import type { PlayerIndex, UnitTypeId } from './ids.js';
import { unitStats } from './query.js';
import type { Ruleset } from './rules.js';
import { unitById, type GameState, type MapCargo, type Unit } from './state.js';

/**
 * Unit creation, removal and resupply, shared by the actions, the turn start
 * and the scripted events. Internal: only `cargoFits` is public (re-exported
 * by game.ts).
 */

/** Adds a full-HP, fully supplied unit at the end of `s.units` (ids only grow). */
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
  s.units.push(u);
  return u;
}

/** Can this transport start the game carrying these units? (Engine boarding rules, cargo cannot carry.) */
export function cargoFits(rules: Ruleset, transport: UnitTypeId, cargo: readonly MapCargo[] | undefined): boolean {
  if (!cargo?.length) return true;
  const c = rules.units[transport]?.carries;
  return !!c && cargo.length <= c.capacity && cargo.every((x) => c.types.includes(x.type) && !!rules.units[x.type]);
}

/** Spawns a placement's cargo inside its transport; false (nothing loaded) when it does not fit. */
export function loadCargo(s: GameState, rules: Ruleset, tr: Unit, cargo: readonly MapCargo[] | undefined): boolean {
  if (!cargo?.length) return true;
  if (!cargoFits(rules, tr.type, cargo)) return false;
  for (const c of cargo) {
    const u = spawnUnit(s, rules, c.type, tr.owner, tr.x, tr.y);
    if (c.hp !== undefined) u.hp = c.hp;
    u.carriedBy = tr.id;
    tr.cargo.push(u.id);
  }
  return true;
}

/** Takes a unit off the board, its cargo first; `countLoss` adds them to the owner's units lost. */
export function removeUnit(s: GameState, u: Unit, events: GameEvent[], countLoss: boolean): void {
  for (const c of u.cargo) {
    const cu = unitById(s, c);
    if (cu) removeUnit(s, cu, events, countLoss);
  }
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

export function isAdjacent(a: { x: number; y: number }, x: number, y: number): boolean {
  return Math.abs(a.x - x) + Math.abs(a.y - y) === 1;
}
