import { powerIndex, type PowerState } from './co.js';
import { resolveBattle, shownHp } from './combat.js';
import { canSeeUnit, visibleTiles } from './fog.js';
import type { PlayerIndex, TerrainId, UnitTypeId } from './ids.js';
import { tileMoveCost, walkPath } from './movement.js';
import { activateEffects, addBattleCharge, canUsePower, canUseTagPower, powerCost } from './powers.js';
import {
  attackRange,
  captureAmount,
  combatantFor,
  hasSkill,
  pickWeapon,
  repairShownHp,
  sameTeam,
  unitCost,
  unitStats,
} from './query.js';
import type { Ruleset } from './rules.js';
import { seedRng } from './rng.js';
import { eventDue, objectiveMet } from './objectives.js';
import {
  createStructures,
  runStructures,
  seamWeapon,
  standingStructures,
  structureAt,
  structureWeapon,
  type StructureEvent,
  type StructureState,
} from './structures.js';
import { inBounds, isProperty, tileIndex, unitAt, unitById, type GameState, type MapCargo, type MapDef, type Unit } from './state.js';

export type Then =
  | { type: 'wait' }
  | { type: 'attack'; x: number; y: number }
  | { type: 'capture' }
  | { type: 'load' }
  | { type: 'join' }
  | { type: 'unload'; drops: { unit: number; x: number; y: number }[] }
  | { type: 'supply' }
  | { type: 'repair'; x: number; y: number }
  | { type: 'dive' }
  | { type: 'surface' }
  | { type: 'explode' }
  | { type: 'launch'; x: number; y: number }
  /** Oozium: destroys the enemy unit on the destination tile and takes its place. */
  | { type: 'engulf' };

export type Action =
  | { type: 'move'; unit: number; path: [number, number][]; then: Then }
  | { type: 'build'; x: number; y: number; unitType: UnitTypeId }
  | { type: 'power'; which: Exclude<PowerState, 'none'> }
  /** Dual Strike Tag Break: the front CO's Super, then a swap gives the partner's Super and a second turn. */
  | { type: 'tagPower' }
  /** Dual Strike: swap front and back CO. Ends the turn, except in the front half of a tag power. */
  | { type: 'swap' }
  | { type: 'endTurn' }
  | { type: 'resign' };

/** What happened, for animations and replays' summaries. */
export type GameEvent =
  | { type: 'moved'; unit: number; path: [number, number][]; trapped: boolean }
  | { type: 'battle'; attacker: number; defender: number; attackerHp: number; defenderHp: number; countered: boolean }
  | { type: 'destroyed'; unit: number }
  | { type: 'captured'; x: number; y: number; by: PlayerIndex }
  | { type: 'capturing'; x: number; y: number; left: number }
  | { type: 'built'; unit: number }
  | { type: 'power'; player: PlayerIndex; which: PowerState; tag?: boolean }
  | { type: 'swapped'; player: PlayerIndex; co: string; tagHalf: 'front' | 'back' | null }
  | { type: 'turn'; player: PlayerIndex; day: number }
  | { type: 'defeated'; player: PlayerIndex }
  | { type: 'gameOver'; winnerTeam: number | null }
  /** Units deployed by a scripted event (reinforcements, factory). */
  | { type: 'deployed'; player: PlayerIndex; units: number[]; kind: 'reinforcements' | 'factory' }
  | { type: 'objective'; index: number; player: PlayerIndex; met: boolean }
  | StructureEvent;

export class ActionError extends Error {}

const INCOME_TERRAINS: ReadonlySet<TerrainId> = new Set(['city', 'base', 'airport', 'port', 'hq']);
const PIPE_SEAM_HP = 99;

function fail(msg: string): never {
  throw new ActionError(msg);
}

export function createGame(map: MapDef, rules: Ruleset, seed: number): GameState {
  if (map.tiles.length !== map.width * map.height) fail('tile count does not match the map size');
  const s: GameState = {
    width: map.width,
    height: map.height,
    tiles: map.tiles.map((t) => ({
      terrain: t.terrain,
      owner: t.owner ?? null,
      capturePoints: rules.general.capturePoints,
      hp: t.terrain === 'pipeSeam' ? PIPE_SEAM_HP : 0,
    })),
    units: [],
    nextUnitId: 1,
    structures: createStructures(map.structures, rules),
    players: map.players.map((p, i) => ({
      index: i,
      army: p.army,
      team: p.team ?? i,
      funds: p.funds ?? map.startingFunds ?? 0,
      co: p.co ? rules.cos[p.co] ?? fail(`unknown CO ${p.co}`) : null,
      charge: 0,
      powerState: 'none',
      powerUses: 0,
      powerFirepower: 0,
      powerDefense: 0,
      ai: p.ai ?? false,
      defeated: false,
      tag: p.tagCo ? { co: rules.cos[p.tagCo] ?? fail(`unknown CO ${p.tagCo}`), charge: 0, powerUses: 0 } : null,
      tagHalf: null,
    })),
    current: 0,
    day: 1,
    weather: map.weather ?? 'clear',
    weatherDaysLeft: 0,
    defaultWeather: map.weather ?? 'clear',
    fog: map.fog ?? false,
    rng: seedRng(seed),
    fundsPerProperty: map.fundsPerProperty ?? 1000,
    dayLimit: map.dayLimit ?? null,
    captureLimit: map.captureLimit ?? null,
    winnerTeam: null,
    objectives: map.objectives ?? [],
    events: map.events ?? [],
    objectiveUnits: [],
    stats: {
      unitsLost: map.players.map(() => 0),
      unitsBuilt: map.players.map(() => 0),
      damageDealt: map.players.map(() => 0),
    },
  };
  for (const st of s.structures) {
    if (st.x < 0 || st.y < 0 || st.x + st.width > s.width || st.y + st.height > s.height) fail('structure out of the map');
    if (st.owner !== null && !s.players[st.owner]) fail('structure owner is not a player');
  }
  const placed = map.units.map((p) => {
    const u = spawnUnit(s, rules, p.type, p.owner, p.x, p.y);
    if (p.hp !== undefined) u.hp = p.hp;
    loadCargo(s, rules, u, p.cargo) || fail('cargo cannot board');
    return u.id;
  });
  for (const o of s.objectives) {
    if (!s.players[o.player]) fail('objective player is not a player');
    s.objectiveUnits.push(o.type === 'protectUnit' ? placed[o.unit] ?? fail('protected unit is not on the map') : null);
  }
  startTurn(s, rules, []);
  return s;
}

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
function loadCargo(s: GameState, rules: Ruleset, tr: Unit, cargo: readonly MapCargo[] | undefined): boolean {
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

function removeUnit(s: GameState, u: Unit, events: GameEvent[], countLoss: boolean): void {
  for (const c of u.cargo) {
    const cu = unitById(s, c);
    if (cu) removeUnit(s, cu, events, countLoss);
  }
  s.units = s.units.filter((x) => x.id !== u.id);
  events.push({ type: 'destroyed', unit: u.id });
  if (countLoss) s.stats.unitsLost[u.owner]!++;
}

function resupply(rules: Ruleset, u: Unit): void {
  const st = unitStats(rules, u.type);
  u.fuel = st.fuel;
  u.ammo = st.ammo;
}

function isAdjacent(a: { x: number; y: number }, x: number, y: number): boolean {
  return Math.abs(a.x - x) + Math.abs(a.y - y) === 1;
}

/** Start of the current player's turn: powers end, fuel burns, income, repairs, resupply. */
function startTurn(s: GameState, rules: Ruleset, events: GameEvent[]): void {
  const p = s.players[s.current]!;
  endPower(p);
  p.tagHalf = null;
  if (s.weatherDaysLeft > 0 && --s.weatherDaysLeft === 0) s.weather = s.defaultWeather;
  events.push({ type: 'turn', player: p.index, day: s.day });

  const own = s.units.filter((u) => u.owner === p.index);
  // Daily fuel; planes and ships out of fuel are lost.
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
  // Income.
  let income = 0;
  for (const t of s.tiles) {
    if (t.owner !== p.index) continue;
    const base = rules.terrains[t.terrain]?.income ?? (INCOME_TERRAINS.has(t.terrain) ? s.fundsPerProperty : 0);
    if (base > 0) income += base + (hasSkill(s, p.index, 'fundsPerProperty') ? 100 : 0);
  }
  p.funds += income;
  // Repairs and resupply on owned properties, then APC / Black Boat / Carrier supply.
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
  for (const u of s.units.filter((x) => x.owner === p.index)) {
    const st = unitStats(rules, u.type);
    if (st.carries && u.type === 'carrier') for (const c of u.cargo) resupply(rules, unitById(s, c)!);
    if (u.carriedBy !== null || (u.type !== 'apc' && u.type !== 'blackBoat')) continue;
    for (const o of s.units) if (o.owner === p.index && o.carriedBy === null && isAdjacent(u, o.x, o.y)) resupply(rules, o);
  }
  for (const u of own) {
    if (u.paralysed) {
      u.paralysed = false;
      u.done = true;
    }
  }
  runStructures(s, rules, p.index, events);
  runEvents(s, rules, p.index, events);
  // Hold-out objectives are met when the named turn starts.
  s.objectives.forEach((o, i) => {
    if (s.winnerTeam === null && o.type === 'day' && s.day >= o.day && (o.turn ?? o.player) === p.index && !s.players[o.player]!.defeated) {
      events.push({ type: 'objective', index: i, player: o.player, met: true });
      finish(s, s.players[o.player]!.team, events);
    }
  });
}

/** Scripted deployments and funds due at the start of this turn. */
function runEvents(s: GameState, rules: Ruleset, player: PlayerIndex, events: GameEvent[]): void {
  for (const e of s.events) {
    if (!eventDue(e, s.day, player)) continue;
    if (e.weather) {
      s.weather = s.defaultWeather = e.weather;
      s.weatherDaysLeft = 0;
    }
    for (const f of e.funds ?? []) if (s.players[f.player]) s.players[f.player]!.funds += f.amount;
    const deployed: number[] = [];
    let owner: PlayerIndex = player;
    for (const p of e.units ?? []) {
      if (!s.players[p.owner] || s.players[p.owner]!.defeated || !inBounds(s, p.x, p.y) || unitAt(s, p.x, p.y)) continue;
      const u = spawnUnit(s, rules, p.type, p.owner, p.x, p.y);
      if (p.hp !== undefined) u.hp = p.hp;
      loadCargo(s, rules, u, p.cargo);
      deployed.push(u.id);
      owner = p.owner;
    }
    if (deployed.length) events.push({ type: 'deployed', player: owner, units: deployed, kind: e.kind ?? 'reinforcements' });
  }
}

/**
 * Rout: no unit left. A player without HQ or lab who owns structures fights
 * on through them (AW2 Andy's Time: destroy the Black Cannon).
 */
function routed(s: GameState, owner: PlayerIndex): boolean {
  if (s.units.some((x) => x.owner === owner)) return false;
  const base = s.tiles.some((t) => t.owner === owner && (t.terrain === 'hq' || t.terrain === 'lab'));
  return base || standingStructures(s, owner).length === 0;
}

function onRepairTile(s: GameState, rules: Ruleset, u: Unit): boolean {
  const t = s.tiles[tileIndex(s, u.x, u.y)]!;
  if (t.owner !== u.owner) return false;
  return unitStats(rules, u.type).repairOn.includes(t.terrain);
}

/** The team that sees the board as the acting player does. */
function viewerVisibility(s: GameState, rules: Ruleset): { vis: Uint8Array; team: number } {
  const team = s.players[s.current]!.team;
  return { vis: visibleTiles(s, rules, team), team };
}

export function applyAction(s: GameState, rules: Ruleset, a: Action): GameEvent[] {
  if (s.winnerTeam !== null) fail('the game is over');
  const events: GameEvent[] = [];
  switch (a.type) {
    case 'move':
      doMove(s, rules, a.unit, a.path, a.then, events);
      break;
    case 'build':
      doBuild(s, rules, a.x, a.y, a.unitType, events);
      break;
    case 'power':
      if (!canUsePower(s, rules, s.current, a.which)) fail('power not available');
      startPower(s, rules, a.which, events);
      break;
    case 'tagPower':
      if (!canUseTagPower(s, rules, s.current)) fail('tag power not available');
      s.players[s.current]!.tagHalf = 'front';
      startPower(s, rules, 'superPower', events);
      break;
    case 'swap':
      doSwap(s, rules, events);
      break;
    case 'endTurn':
      endTurn(s, rules, events);
      break;
    case 'resign':
      defeat(s, rules, s.current, null, events);
      if (s.winnerTeam === null) endTurn(s, rules, events);
      break;
  }
  checkLimits(s, rules, events);
  return events;
}

function doBuild(s: GameState, rules: Ruleset, x: number, y: number, type: UnitTypeId, events: GameEvent[]): void {
  const p = s.players[s.current]!;
  if (!inBounds(s, x, y)) fail('out of the map');
  const t = s.tiles[tileIndex(s, x, y)]!;
  if (t.owner !== p.index) fail('not your property');
  if (unitAt(s, x, y)) fail('tile occupied');
  if (rules.choice.bannedUnits?.includes(type)) fail('unit banned on this map');
  const st = unitStats(rules, type);
  const factory: Partial<Record<TerrainId, string[]>> = {
    base: ['foot', 'directVehicle', 'indirectVehicle'],
    airport: ['plane', 'copter'],
    port: ['navy'],
  };
  if (hasSkill(s, p.index, 'deployFromCities')) factory.city = ['foot', 'directVehicle', 'indirectVehicle'];
  if (!factory[t.terrain]?.includes(st.unitClass)) fail('cannot build that here');
  const cost = unitCost(s, rules, p.index, type);
  if (p.funds < cost) fail('not enough funds');
  p.funds -= cost;
  const u = spawnUnit(s, rules, type, p.index, x, y);
  u.done = true;
  s.stats.unitsBuilt[p.index]!++;
  events.push({ type: 'built', unit: u.id });
}

/** ActivatePower: the front CO's power (charge checked by the caller). */
function startPower(s: GameState, rules: Ruleset, which: Exclude<PowerState, 'none'>, events: GameEvent[]): void {
  const p = s.players[s.current]!;
  p.charge = Math.max(0, p.charge - powerCost(s, rules, p.index, which));
  p.powerState = which;
  p.powerUses++;
  events.push({ type: 'power', player: p.index, which, ...(p.tagHalf ? { tag: true } : {}) });
  activateEffects(s, rules, p.index, p.co!.blocks[powerIndex(which)], (t, x, y) => spawnUnit(s, rules, t, p.index, x, y));
}

/** Player_EndPower: the front CO back to day-to-day. */
function endPower(p: GameState['players'][number]): void {
  p.powerState = 'none';
  p.powerFirepower = 0;
  p.powerDefense = 0;
}

/**
 * Menu_SwapCo / UnitAction_SwapCo. Outside a tag power the swap uses up the
 * turn. In the front half of a tag power the partner comes in with its own
 * Super CO Power and every unit can act again (Player_RefreshUnits).
 */
function doSwap(s: GameState, rules: Ruleset, events: GameEvent[]): void {
  const p = s.players[s.current]!;
  if (!p.tag || !p.co) fail('no tag partner');
  if (p.tagHalf === 'back') fail('the tag power is already in its second half');
  endPower(p);
  const front = { co: p.co, charge: p.charge, powerUses: p.powerUses };
  p.co = p.tag.co;
  p.charge = p.tag.charge;
  p.powerUses = p.tag.powerUses;
  p.tag = front;
  if (p.tagHalf === null) {
    events.push({ type: 'swapped', player: p.index, co: `${p.co.game}:${p.co.id}`, tagHalf: null });
    endTurn(s, rules, events);
    return;
  }
  p.tagHalf = 'back';
  events.push({ type: 'swapped', player: p.index, co: `${p.co.game}:${p.co.id}`, tagHalf: 'back' });
  for (const u of s.units) {
    if (u.owner !== p.index || u.carriedBy !== null) continue;
    u.done = false;
    u.paralysed = false;
  }
  startPower(s, rules, 'superPower', events);
}

function doMove(s: GameState, rules: Ruleset, id: number, path: [number, number][], then: Then, events: GameEvent[]): void {
  const u = unitById(s, id) ?? fail('no such unit');
  if (u.owner !== s.current) fail('not your unit');
  if (u.done) fail('unit already acted');
  if (u.carriedBy !== null) fail('unit is aboard a transport');
  const walk = walkPath(s, rules, u, path);
  if (!walk.ok) fail('invalid path');
  if (walk.trapped && !s.fog) fail('path goes through an enemy');
  const dest = walk.walked.length ? walk.walked[walk.walked.length - 1]! : ([u.x, u.y] as [number, number]);
  const occupant = s.units.find((o) => o.id !== u.id && o.carriedBy === null && o.x === dest[0] && o.y === dest[1]);
  const moved = walk.walked.length > 0;
  if (occupant && !walk.trapped && then.type !== 'join' && then.type !== 'load' && then.type !== 'engulf') fail('destination occupied');
  if (walk.trapped && then.type !== 'wait') fail('trapped: the unit can only wait');

  // Leaving a property resets its capture.
  if (moved && u.capture) {
    s.tiles[tileIndex(s, u.x, u.y)]!.capturePoints = rules.general.capturePoints;
    u.capture = 0;
  }
  if (u.type !== 'oozium') u.fuel = Math.max(0, u.fuel - walk.cost * fuelRateFor(s, rules, u));
  u.x = dest[0];
  u.y = dest[1];
  u.done = true;
  events.push({ type: 'moved', unit: u.id, path: walk.walked, trapped: walk.trapped });
  if (walk.trapped) return;

  const st = unitStats(rules, u.type);
  switch (then.type) {
    case 'wait':
      break;
    case 'attack': {
      if (moved && st.minRange > 1) fail('indirect units cannot move and fire');
      attack(s, rules, u, then.x, then.y, events);
      break;
    }
    case 'capture': {
      if (!st.captures) fail('this unit cannot capture');
      const t = s.tiles[tileIndex(s, u.x, u.y)]!;
      if (!isProperty(t.terrain) || (t.owner !== null && sameTeam(s, t.owner, u.owner))) fail('nothing to capture');
      t.capturePoints -= captureAmount(s, u.owner, shownHp(u.hp));
      u.capture = 1;
      if (t.capturePoints <= 0) completeCapture(s, rules, u, t, events);
      else events.push({ type: 'capturing', x: u.x, y: u.y, left: t.capturePoints });
      break;
    }
    case 'load': {
      const tr = occupant ?? fail('no transport there');
      const tst = unitStats(rules, tr.type);
      if (tr.owner !== u.owner || !tst.carries?.types.includes(u.type)) fail('cannot board');
      if (tr.cargo.length >= tst.carries.capacity) fail('transport full');
      tr.cargo.push(u.id);
      u.carriedBy = tr.id;
      break;
    }
    case 'join': {
      const o = occupant ?? fail('nothing to join');
      if (o.owner !== u.owner || o.type !== u.type || shownHp(o.hp) >= 10 || o.cargo.length || u.cargo.length) fail('cannot join');
      const total = shownHp(o.hp) + shownHp(u.hp);
      if (total > 10) s.players[u.owner]!.funds += Math.floor(((total - 10) * unitCost(s, rules, u.owner, u.type)) / 10);
      o.hp = Math.min(100, o.hp + u.hp);
      o.fuel = Math.min(st.fuel, o.fuel + u.fuel);
      o.ammo = Math.min(st.ammo, o.ammo + u.ammo);
      o.done = true;
      s.units = s.units.filter((x) => x.id !== u.id);
      break;
    }
    case 'unload': {
      if (!then.drops.length) fail('nothing to unload');
      for (const d of then.drops) {
        const c = u.cargo.includes(d.unit) ? unitById(s, d.unit)! : fail('not carried');
        if (!isAdjacent(u, d.x, d.y) || !inBounds(s, d.x, d.y)) fail('drop tile not adjacent');
        if (unitAt(s, d.x, d.y)) fail('drop tile occupied');
        if (tileMoveCost(s, rules, c, u.x, u.y) < 0 || tileMoveCost(s, rules, c, d.x, d.y) < 0) fail('cargo cannot stand there');
        c.carriedBy = null;
        c.x = d.x;
        c.y = d.y;
        c.done = true;
        u.cargo = u.cargo.filter((x) => x !== c.id);
      }
      break;
    }
    case 'supply': {
      if (u.type !== 'apc' && u.type !== 'blackBoat') fail('cannot supply');
      for (const o of s.units) if (o.owner === u.owner && o.carriedBy === null && isAdjacent(u, o.x, o.y)) resupply(rules, o);
      break;
    }
    case 'repair': {
      if (u.type !== 'blackBoat') fail('cannot repair');
      const o = unitAt(s, then.x, then.y);
      if (!o || o.owner !== u.owner || !isAdjacent(u, o.x, o.y)) fail('nothing to repair');
      resupply(rules, o);
      const cost = Math.floor(unitCost(s, rules, u.owner, o.type) / 10);
      const p = s.players[u.owner]!;
      if (shownHp(o.hp) < 10 && p.funds >= cost) {
        p.funds -= cost;
        o.hp = Math.min(100, (shownHp(o.hp) + 1) * 10);
      }
      break;
    }
    case 'dive':
      if ((u.type !== 'sub' && u.type !== 'stealth') || u.dived) fail('cannot dive');
      u.dived = true;
      break;
    case 'surface':
      if (!u.dived) fail('not dived');
      u.dived = false;
      break;
    case 'explode': {
      if (u.type !== 'blackBomb') fail('cannot explode');
      removeUnit(s, u, events, false);
      for (const o of s.units) {
        if (o.carriedBy === null && o.type !== 'oozium' && Math.abs(o.x - u.x) + Math.abs(o.y - u.y) <= 3) o.hp = Math.max(1, o.hp - 50);
      }
      break;
    }
    case 'engulf': {
      // UnitMenu_OoziumHidden / func_020dd89c: the unit there (and its cargo) is destroyed.
      if (u.type !== 'oozium') fail('cannot engulf');
      const o = occupant && !sameTeam(s, occupant.owner, u.owner) ? occupant : fail('no enemy there');
      const owner = o.owner;
      removeUnit(s, o, events, true);
      if (routed(s, owner)) defeat(s, rules, owner, u.owner, events);
      break;
    }
    case 'launch': {
      const t = s.tiles[tileIndex(s, u.x, u.y)]!;
      if (t.terrain !== 'silo' || st.unitClass !== 'foot') fail('no silo here');
      if (!inBounds(s, then.x, then.y)) fail('out of the map');
      t.terrain = 'siloUsed';
      for (const o of s.units) {
        if (o.carriedBy === null && o.type !== 'oozium' && Math.abs(o.x - then.x) + Math.abs(o.y - then.y) <= 2) o.hp = Math.max(1, o.hp - 30);
      }
      break;
    }
  }
}

function fuelRateFor(s: GameState, rules: Ruleset, u: Unit): number {
  const rate = rules.fuelRate[s.weather] ?? 1;
  return rate > 1 && hasSkill(s, u.owner, 'snowFirepower') ? 1 : rate;
}

function completeCapture(s: GameState, rules: Ruleset, u: Unit, t: GameState['tiles'][number], events: GameEvent[]): void {
  const previous = t.owner;
  t.owner = u.owner;
  t.capturePoints = rules.general.capturePoints;
  u.capture = 0;
  events.push({ type: 'captured', x: u.x, y: u.y, by: u.owner });
  if (previous === null) return;
  if (t.terrain === 'hq') {
    t.terrain = 'city';
    defeat(s, rules, previous, u.owner, events, true);
  } else if (t.terrain === 'lab') {
    const hasHq = s.tiles.some((x) => x.terrain === 'hq' && x.owner === previous);
    const labsLeft = s.tiles.some((x) => x.terrain === 'lab' && x.owner === previous);
    if (!hasHq && !labsLeft) defeat(s, rules, previous, u.owner, events, true);
  }
}

function attack(s: GameState, rules: Ruleset, u: Unit, tx: number, ty: number, events: GameEvent[]): void {
  const dist = Math.abs(u.x - tx) + Math.abs(u.y - ty);
  const [minR, maxR] = attackRange(s, rules, u);
  if (dist < minR || dist > maxR) fail('target out of range');
  const target = unitAt(s, tx, ty);
  if (!target) {
    const st = structureAt(s, tx, ty);
    if (st) attackStructure(s, rules, u, st, events);
    else attackSeam(s, rules, u, tx, ty);
    return;
  }
  const { vis, team } = viewerVisibility(s, rules);
  if (sameTeam(s, target.owner, u.owner) || !canSeeUnit(s, vis, team, target)) fail('no enemy there');
  const w = pickWeapon(rules, u, target) ?? fail('cannot attack that unit');
  const back = dist === 1 ? pickWeapon(rules, target, u) : null;
  const canCounter = !!back && unitStats(rules, target.type).minRange === 1;
  const first = canCounter && hasSkill(s, target.owner, 'counterFirst');
  const atk = combatantFor(s, rules, u, w.chart, target.type);
  const def = combatantFor(s, rules, target, back?.chart ?? 0, u.type);
  // Counter Break (Sonja): the defender strikes first, the attacker answers.
  const r = first ? resolveBattle(rules.base, def, atk, true, s.rng) : resolveBattle(rules.base, atk, def, canCounter, s.rng);
  const attackerHp = first ? r.defenderHp : r.attackerHp;
  const defenderHp = first ? r.attackerHp : r.defenderHp;
  const countered = first || r.countered;
  if (w.weapon === 'primary') u.ammo--;
  if (countered && back?.weapon === 'primary') target.ammo--;
  const lostDef = shownHp(target.hp) - shownHp(defenderHp);
  const lostAtk = shownHp(u.hp) - shownHp(attackerHp);
  addBattleCharge(s, rules, u, lostAtk, target, lostDef);
  if (hasSkill(s, u.owner, 'damageToFunds')) {
    s.players[u.owner]!.funds += Math.floor((lostDef * unitStats(rules, target.type).cost) / 10 / 2);
  }
  s.stats.damageDealt[u.owner]! += lostDef;
  s.stats.damageDealt[target.owner]! += lostAtk;
  u.hp = attackerHp;
  target.hp = defenderHp;
  events.push({ type: 'battle', attacker: u.id, defender: target.id, attackerHp, defenderHp, countered });
  for (const dead of [target, u]) {
    if (dead.hp > 0) continue;
    const owner = dead.owner;
    removeUnit(s, dead, events, true);
    if (routed(s, owner)) defeat(s, rules, owner, dead === u ? target.owner : u.owner, events);
  }
}

function attackSeam(s: GameState, rules: Ruleset, u: Unit, x: number, y: number): void {
  const t = inBounds(s, x, y) ? s.tiles[tileIndex(s, x, y)]! : fail('out of the map');
  if (t.terrain !== 'pipeSeam') fail('nothing to attack');
  const weapon = seamWeapon(rules, u) ?? fail('cannot attack the seam');
  const chart = weapon.chart;
  const atk = combatantFor(s, rules, u, chart, u.type);
  // A seam has no terrain stars or CO: plain defense 100.
  const r = resolveBattle(rules.base, atk, { ...atk, hp: t.hp, chart: 0, defenseBonus: 0, globalDefense: 0, terrainDefense10: 0 }, false, s.rng);
  if (weapon.weapon === 'primary') u.ammo--;
  t.hp = r.defenderHp;
  if (t.hp <= 0) {
    t.terrain = 'brokenSeam';
    t.hp = 0;
  }
}

function attackStructure(s: GameState, rules: Ruleset, u: Unit, st: StructureState, events: GameEvent[]): void {
  if (st.owner !== null && sameTeam(s, st.owner, u.owner)) fail('cannot attack an allied structure');
  const w = structureWeapon(rules, u, st) ?? fail('cannot attack that structure');
  const atk = combatantFor(s, rules, u, w.chart, u.type);
  // Like a pipe seam: no terrain stars, no CO, no counterattack.
  const r = resolveBattle(rules.base, atk, { ...atk, hp: st.hp, chart: 0, defenseBonus: 0, globalDefense: 0, terrainDefense10: 0 }, false, s.rng);
  if (w.weapon === 'primary') u.ammo--;
  st.hp = Math.max(0, r.defenderHp);
  events.push({ type: 'structureHit', structure: st.id, attacker: u.id, hp: st.hp });
  if (st.hp > 0) return;
  st.destroyed = true;
  // 1x1 objects leave plain ground (MapObject_DestroyMinicannon, ..._DestroyBlackCrystal); a Grand
  // Bolt weak point becomes Grand Bolt body; large ones stay as wreckage.
  if (st.width === 1 && st.height === 1 && st.type !== 'gboltWeakPoint') s.tiles[tileIndex(s, st.x, st.y)]!.terrain = 'plain';
  events.push({ type: 'structureDestroyed', structure: st.id });
  if (st.owner !== null && routed(s, st.owner)) defeat(s, rules, st.owner, u.owner, events);
}

function defeat(s: GameState, rules: Ruleset, loser: PlayerIndex, by: PlayerIndex | null, events: GameEvent[], captured = false): void {
  const p = s.players[loser]!;
  if (p.defeated) return;
  p.defeated = true;
  events.push({ type: 'defeated', player: loser });
  for (const u of s.units.filter((x) => x.owner === loser)) removeUnit(s, u, events, false);
  // DS LinkPlayerDefeatTask_TransferProperties: the buildings go to whoever
  // captured the HQ (or the last lab), else back to neutral, HQs as cities;
  // that team's captures of them stop.
  const heir = captured ? by : null;
  for (let i = 0; i < s.tiles.length; i++) {
    const t = s.tiles[i]!;
    if (t.owner !== loser) continue;
    t.owner = heir;
    if (t.terrain === 'hq') t.terrain = 'city';
    if (heir === null) continue;
    const x = i % s.width;
    const y = Math.floor(i / s.width);
    const capturer = unitAt(s, x, y);
    if (capturer?.capture && sameTeam(s, capturer.owner, heir)) {
      capturer.capture = 0;
      t.capturePoints = rules.general.capturePoints;
    }
  }
  const teams = new Set(s.players.filter((x) => !x.defeated).map((x) => x.team));
  if (teams.size <= 1) {
    s.winnerTeam = teams.size === 1 ? [...teams][0]! : null;
    events.push({ type: 'gameOver', winnerTeam: s.winnerTeam });
  }
}

function endTurn(s: GameState, rules: Ruleset, events: GameEvent[]): void {
  if (s.winnerTeam !== null) return;
  const n = s.players.length;
  let next = s.current;
  do {
    next = (next + 1) % n;
    if (next === 0) s.day++;
  } while (s.players[next]!.defeated && next !== s.current);
  s.current = next;
  startTurn(s, rules, events);
}

function checkLimits(s: GameState, rules: Ruleset, events: GameEvent[]): void {
  if (s.winnerTeam !== null) return;
  checkObjectives(s, rules, events);
  if (s.winnerTeam !== null) return;
  const count = (team: number) =>
    s.tiles.filter((t) => t.owner !== null && isProperty(t.terrain) && s.players[t.owner]!.team === team).length;
  const teams = [...new Set(s.players.filter((p) => !p.defeated).map((p) => p.team))];
  if (s.captureLimit !== null) {
    const winner = teams.find((t) => count(t) >= s.captureLimit!);
    if (winner !== undefined) finish(s, winner, events);
  }
  if (s.winnerTeam === null && s.dayLimit !== null && s.day > s.dayLimit) {
    const ranked = teams.map((t) => ({ t, n: count(t) })).sort((a, b) => b.n - a.n);
    finish(s, ranked.length > 1 && ranked[0]!.n === ranked[1]!.n ? null : ranked[0]?.t ?? null, events);
  }
}

function checkObjectives(s: GameState, rules: Ruleset, events: GameEvent[]): void {
  s.objectives.forEach((o, i) => {
    if (s.winnerTeam !== null || s.players[o.player]!.defeated) return;
    if (o.type === 'protectUnit') {
      const id = s.objectiveUnits[i];
      if (id !== null && id !== undefined && !unitById(s, id)) {
        events.push({ type: 'objective', index: i, player: o.player, met: false });
        defeat(s, rules, o.player, null, events);
      }
    } else if (objectiveMet(s, o)) {
      events.push({ type: 'objective', index: i, player: o.player, met: true });
      finish(s, s.players[o.player]!.team, events);
    }
  });
}

function finish(s: GameState, winner: number | null, events: GameEvent[]): void {
  s.winnerTeam = winner;
  events.push({ type: 'gameOver', winnerTeam: winner });
}

