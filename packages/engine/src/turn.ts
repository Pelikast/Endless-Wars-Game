import { shownHp } from './combat.js';
import type { GameEvent } from './game.js';
import type { PlayerIndex } from './ids.js';
import { eventDue, eventHeld, type MapEvent } from './objectives.js';
import { checkHoldOut } from './outcome.js';
import { hasSkill, playerIncome, repairShownHp, unitCost, unitStats } from './query.js';
import type { Ruleset } from './rules.js';
import { inBounds, playerAt, tileAt, unitAt, unitById, type GameState, type Player, type Unit } from './state.js';
import { runStructures } from './structures.js';
import { isAdjacent, removeUnit, resupply, spawnPlacement } from './units.js';

/** Turn changes: the next player's turn start (fuel, income, repairs, structures, scripted events). */

/** Properties that earn `fundsPerProperty` when the ruleset gives the terrain no income of its own. */

/** Player_EndPower: the front CO back to day-to-day. */
export function endPower(p: Player): void {
  p.powerState = 'none';
  p.powerFirepower = 0;
  p.powerDefense = 0;
}

/** Passes the turn to the next player still in the game (a new day after the last seat). */
export function endTurn(s: GameState, rules: Ruleset, events: GameEvent[]): void {
  if (s.winnerTeam !== null) return;
  const n = s.players.length;
  let next = s.current;
  do {
    next = (next + 1) % n;
    if (next === 0) s.day++;
  } while (playerAt(s, next).defeated && next !== s.current);
  s.current = next;
  startTurn(s, rules, events);
}

/**
 * Start of the current player's turn: powers end, fuel burns, income, repairs,
 * resupply, paralysis wears off, then structures, scripted events and
 * hold-out objectives. The order matters: it is the games' and replays depend on it.
 */
export function startTurn(s: GameState, rules: Ruleset, events: GameEvent[]): void {
  const p = playerAt(s, s.current);
  endPower(p);
  p.tagHalf = null;
  if (s.weatherDaysLeft > 0 && --s.weatherDaysLeft === 0) s.weather = s.defaultWeather;
  events.push({ type: 'turn', player: p.index, day: s.day });

  const own = s.units.filter((u) => u.owner === p.index);
  burnFuel(s, rules, p, own, events);
  p.funds += playerIncome(s, rules, p);
  repairOnProperties(s, rules, p);
  supplyFromTransports(s, rules, p);
  for (const u of own) {
    if (u.paralysed) {
      u.paralysed = false;
      u.done = true;
    }
  }
  runStructures(s, rules, p.index, events);
  runEvents(s, rules, p.index, events);
  checkHoldOut(s, p.index, events);
}

/** Daily fuel (dived units burn more); planes, copters and ships out of fuel are lost unless on a repair tile. */
function burnFuel(s: GameState, rules: Ruleset, p: Player, own: Unit[], events: GameEvent[]): void {
  for (const u of own) {
    u.done = false;
    if (u.carriedBy !== null) continue;
    const st = unitStats(rules, u.type);
    let burn = u.dived ? (u.type === 'stealth' ? 8 : 5) : st.fuelPerDay;
    if ((st.unitClass === 'plane' || st.unitClass === 'copter') && hasSkill(s, p.index, 'airFuelSaving')) burn = Math.max(0, burn - 2);
    if (s.day > 1) u.fuel = Math.max(0, u.fuel - burn);
    if (u.fuel === 0 && (st.unitClass === 'plane' || st.unitClass === 'copter' || st.unitClass === 'navy')) {
      if (!onRepairTile(s, rules, u)) removeUnit(s, u, events, true);
    }
  }
}

/** Repairs (paid per shown HP, as far as funds go) and resupply on owned properties. */
function repairOnProperties(s: GameState, rules: Ruleset, p: Player): void {
  for (const u of s.units.filter((x) => x.owner === p.index && x.carriedBy === null)) {
    if (!onRepairTile(s, rules, u)) continue;
    resupply(rules, u);
    const step = repairShownHp(s, rules, p.index);
    const missing = 10 - shownHp(u.hp);
    const hpGain = Math.min(step, missing);
    const costPerHp = Math.floor(unitCost(s, rules, p.index, u.type) / 10);
    const affordable = costPerHp > 0 ? Math.min(hpGain, Math.floor(p.funds / costPerHp)) : hpGain;
    if (affordable > 0) {
      p.funds -= affordable * costPerHp;
      u.hp = Math.min(100, (shownHp(u.hp) + affordable) * 10);
    }
  }
}

/** A Carrier resupplies its cargo; an APC or Black Boat the units next to it. */
function supplyFromTransports(s: GameState, rules: Ruleset, p: Player): void {
  for (const u of s.units.filter((x) => x.owner === p.index)) {
    const st = unitStats(rules, u.type);
    if (st.carries && u.type === 'carrier') {
      for (const c of u.cargo) {
        const cargo = unitById(s, c);
        if (!cargo) throw new RangeError(`carried unit ${c} is missing`);
        resupply(rules, cargo);
      }
    }
    if (u.carriedBy !== null || (u.type !== 'apc' && u.type !== 'blackBoat')) continue;
    for (const o of s.units) if (o.owner === p.index && o.carriedBy === null && isAdjacent(u, o.x, o.y)) resupply(rules, o);
  }
}

function onRepairTile(s: GameState, rules: Ruleset, u: Unit): boolean {
  const t = tileAt(s, u.x, u.y);
  if (t.owner !== u.owner) return false;
  return unitStats(rules, u.type).repairOn.includes(t.terrain);
}

/** Scripted weather, funds and deployments due at the start of this turn. */
function runEvents(s: GameState, rules: Ruleset, player: PlayerIndex, events: GameEvent[]): void {
  for (const e of s.events) if (eventDue(e, s.day, player)) runEvent(s, rules, e, player, events);
}

/** After an action: the `held` events whose tiles a team now holds run, once (they leave the list). */
export function runHeldEvents(s: GameState, rules: Ruleset, events: GameEvent[]): void {
  const due = s.events.filter((e) => eventHeld(s, e));
  if (!due.length) return;
  s.events = s.events.filter((e) => !due.includes(e));
  for (const e of due) runEvent(s, rules, e, s.current, events);
}

function runEvent(s: GameState, rules: Ruleset, e: MapEvent, player: PlayerIndex, events: GameEvent[]): void {
  if (e.weather) {
    s.weather = s.defaultWeather = e.weather;
    s.weatherDaysLeft = 0;
  }
  if (e.stopVolcanoes) for (const st of s.structures) if (st.type === 'volcano') st.targets = [];
  for (const f of e.funds ?? []) {
    const to = s.players[f.player];
    if (to) to.funds += f.amount;
  }
  const deployed: number[] = [];
  let owner: PlayerIndex = player;
  for (const p of e.units ?? []) {
    const to = s.players[p.owner];
    // As in the games, a unit whose tile is taken is not deployed.
    if (!to || to.defeated || !inBounds(s, p.x, p.y) || unitAt(s, p.x, p.y)) continue;
    deployed.push(spawnPlacement(s, rules, p).unit.id);
    owner = p.owner;
  }
  if (deployed.length) events.push({ type: 'deployed', player: owner, units: deployed, kind: e.kind ?? 'reinforcements' });
}
