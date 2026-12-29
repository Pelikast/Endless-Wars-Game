import { requireShape } from './action-shape.js';
import { powerIndex, type PowerState } from './co.js';
import { shownHp } from './combat.js';
import { attack } from './attack.js';
import { fail } from './errors.js';
import { actingVision, canSeeUnit } from './fog.js';
import { rememberGbaAi, settleReserved, type GbaAiMemo } from './gbaai.js';
import { engageCaptureLuckLock } from './luck.js';
import { joinGuards, placeGuards } from './objectives.js';
import type { PlayerIndex, TerrainId, UnitTypeId } from './ids.js';
import { tileMoveCost, walkPath, type PathCheck } from './movement.js';
import { runLimits, defeat, routed, timeUp } from './outcome.js';
import { activateEffects, canUsePower, canUseTagPower, LOCKED_CHARGE, powerCost } from './powers.js';
import { canJoin, captureAmount, fuelRate, hasSkill, sameTeam, unitCost, unitStats } from './query.js';
import { cloneData, type Ruleset } from './rules.js';
import { seedRng } from './rng.js';
import { createSatellite, fireLaser, launchAtSatellite } from './satellite.js';
import { joinInMoversSlot } from './slots.js';
import { createStructures, type StructureEvent } from './structures.js';
import { endPower, endTurn, runHeldEvents, startTurn } from './turn.js';
import { weatherChances } from './weather.js';
import { inBounds, isProperty, playerAt, tileAt, unitAt, unitById, type GameState, type MapDef, type TileState, type Unit } from './state.js';
import { damageArea, dropCapture, isAdjacent, MISSILE_RADIUS, removeUnit, resupply, spawnPlacement, spawnUnit, supplyAdjacent } from './units.js';

export { ActionError } from './errors.js';
export { cargoFits } from './units.js';

/**
 * The rules engine's entry points: `createGame` and `applyAction`. Every
 * action is checked here; the turn start lives in turn.ts, battles in
 * attack.ts, defeat and victory in outcome.ts.
 */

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

/** An order; `memo`: what the AW1 computer's decision adds to its turn's memory (gbaai.ts), ignored for anyone else. */
export type Action = Order & { memo?: GbaAiMemo };

/** The order alone, without the computer's memory: what another seat may be told, and what two orders are compared by. */
export function withoutMemo(a: Action): Action {
  const order = { ...a };
  delete order.memo;
  return order;
}

type Order =
  | { type: 'move'; unit: number; path: [number, number][]; then: Then }
  | { type: 'build'; x: number; y: number; unitType: UnitTypeId }
  | { type: 'power'; which: Exclude<PowerState, 'none'> }
  /** Dual Strike Tag Break: the front CO's Super, then a swap gives the partner's Super and a second turn. */
  | { type: 'tagPower' }
  /** Dual Strike: swap front and back CO. Ends the turn, except in the front half of a tag power. */
  | { type: 'swap' }
  | { type: 'endTurn' }
  | { type: 'resign' }
  /** The real-time limit's clock ran out on this team's turn (`Objective` `timeLimit`, counted by the client). */
  | { type: 'timeUp' }
  /** The battle satellite's laser is charged (`MapDef.satellite`, counted by the client): it strikes the map. */
  | { type: 'laser' };

/** What happened, for animations and replays' summaries. */
export type GameEvent =
  /** `trapped`: a unit the army did not see stopped the move, or a drop at the end of it. */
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
  /** A scripted event's missile fell on (x, y) (`MapEvent.strike`): the units it hit and their HP left. */
  | { type: 'strike'; x: number; y: number; hits: { unit: number; hp: number }[] }
  | { type: 'objective'; index: number; player: PlayerIndex; met: boolean }
  /** A silo's missile reached the battle satellite: `hit` (one HP off), `down` (its last), `seized` (its own team launched: that team wins). */
  | { type: 'satellite'; what: 'hit' | 'down' | 'seized'; player: PlayerIndex }
  /** The satellite's laser struck around `at` (null: no site worth it): the units hit and their HP left. */
  | { type: 'laser'; at: { x: number; y: number } | null; hits: { unit: number; hp: number }[] }
  | StructureEvent;

/** Internal HP of an intact pipe seam. */
export const PIPE_SEAM_HP = 99;

/** Factory terrains and the unit classes they build. */
const FACTORY_CLASSES: Partial<Record<TerrainId, string[]>> = {
  base: ['foot', 'directVehicle', 'indirectVehicle'],
  airport: ['plane', 'copter'],
  port: ['navy'],
};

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
      charge: p.powerLocked ? LOCKED_CHARGE : 0,
      powerState: 'none',
      powerUses: 0,
      powerFirepower: 0,
      powerDefense: 0,
      ai: p.ai ?? false,
      defeated: false,
      tag: p.tagCo ? { co: rules.cos[p.tagCo] ?? fail(`unknown CO ${p.tagCo}`), charge: 0, powerUses: 0 } : null,
      tagHalf: null,
      ...(p.gbaAiProfile ? { gbaAiProfile: cloneData(p.gbaAiProfile) } : {}),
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
  if (map.aiProfileSet !== undefined) s.aiProfileSet = map.aiProfileSet;
  if (map.aiSparesSeams) s.aiSparesSeams = true;
  if (map.noRout) s.noRout = true;
  if (map.scriptedTurns?.length) s.scriptedTurns = cloneData(map.scriptedTurns);
  if (map.luckLock) s.luckLock = cloneData(map.luckLock);
  const satellite = createSatellite(map.satellite);
  if (satellite) {
    if (!s.players[satellite.owner]) fail('satellite owner is not a player');
    s.satellite = satellite;
  }
  const placed = map.units.map((p) => {
    const { unit, loaded } = spawnPlacement(s, rules, p);
    if (!loaded) fail('cargo cannot board');
    return unit.id;
  });
  for (const o of s.objectives) if (!s.players[o.player]) fail('objective player is not a player');
  placeGuards(s, placed);
  startTurn(s, rules, []);
  // The first turn is not a turn change for the game (its picker, 0x080353A8, is reached from the turn-change
  // routine only: the emulator's Day 1 shows no call), so the draws start with the next turn start.
  if (map.randomWeather) s.randomWeather = weatherChances(s, rules);
  return s;
}

/**
 * Plays one action of the current player, in place, and returns what happened.
 * Throws ActionError when the rules refuse it (see errors.ts: the state may
 * then be partly changed).
 */
export function applyAction(s: GameState, rules: Ruleset, a: Action): GameEvent[] {
  if (s.winnerTeam !== null) fail('the game is over');
  requireShape(a);
  const events: GameEvent[] = [];
  // Before the order plays: a unit it removes must leave with its request, and End turn drops the turn's memory.
  const actor = playerAt(s, s.current);
  const memo = actor.ai && rules.base === 'aw1' ? a.memo : undefined;
  if (memo) rememberGbaAi(s, actor, memo);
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
      playerAt(s, s.current).tagHalf = 'front';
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
    case 'timeUp':
      timeUp(s, events);
      break;
    case 'laser':
      fireLaser(s, rules, events);
      break;
    default:
      // Actions come from the network too (ranked replays): refuse unknown types rather than skip them.
      fail('unknown action');
  }
  if (memo) settleReserved(s, memo);
  if (s.winnerTeam === null) runHeldEvents(s, rules, events);
  runLimits(s, rules, events);
  return events;
}

function doBuild(s: GameState, rules: Ruleset, x: number, y: number, type: UnitTypeId, events: GameEvent[]): void {
  const p = playerAt(s, s.current);
  if (!inBounds(s, x, y)) fail('out of the map');
  const t = tileAt(s, x, y);
  if (t.owner !== p.index) fail('not your property');
  if (unitAt(s, x, y)) fail('tile occupied');
  if (rules.choice.bannedUnits?.includes(type)) fail('unit banned on this map');
  const st = unitStats(rules, type);
  const builds = hasSkill(s, p.index, 'deployFromCities') && t.terrain === 'city' ? FACTORY_CLASSES.base : FACTORY_CLASSES[t.terrain];
  if (!builds?.includes(st.unitClass)) fail('cannot build that here');
  const cost = unitCost(s, rules, p.index, type);
  if (p.funds < cost) fail('not enough funds');
  p.funds -= cost;
  const u = spawnUnit(s, rules, type, p.index, x, y);
  u.done = true;
  s.stats.unitsBuilt[p.index]!++;
  events.push({ type: 'built', unit: u.id });
}

/**
 * ActivatePower: the front CO's power (charge checked by the caller). The use
 * is counted before the cost is taken (DS CountPowerUse then SpendPowerCharge,
 * AW2 sub_0804438C), so what stays on the meter pays the next, dearer stars.
 */
function startPower(s: GameState, rules: Ruleset, which: Exclude<PowerState, 'none'>, events: GameEvent[]): void {
  const p = playerAt(s, s.current);
  const co = p.co ?? fail('no CO');
  p.powerUses++;
  p.charge = Math.max(0, p.charge - powerCost(s, rules, p.index, which));
  p.powerState = which;
  events.push({ type: 'power', player: p.index, which, ...(p.tagHalf ? { tag: true } : {}) });
  activateEffects(s, rules, p.index, co.blocks[powerIndex(which)], (t, x, y) => spawnUnit(s, rules, t, p.index, x, y));
}

/**
 * Menu_SwapCo / UnitAction_SwapCo. Outside a tag power the swap uses up the
 * turn. In the front half of a tag power the partner comes in with its own
 * Super CO Power and every unit can act again (Player_RefreshUnits).
 */
function doSwap(s: GameState, rules: Ruleset, events: GameEvent[]): void {
  const p = playerAt(s, s.current);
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

/** A move the rules accept, before anything on the board changes. */
interface PlannedMove {
  u: Unit;
  walk: PathCheck;
  dest: [number, number];
  /** Another unit on the destination tile: the one to join, board or engulf. */
  occupant: Unit | undefined;
  moved: boolean;
  /** The units the army did not see when the order was given (fog, or dived): what a drop may run into. */
  unseen: ReadonlySet<number>;
}

/**
 * A unit's move and what it does at the end of it. The path is checked and
 * walked first; a move that runs into an enemy the army does not see (hidden
 * in fog, or dived) stops in front of it ("trapped") and can only Wait.
 */
function doMove(s: GameState, rules: Ruleset, id: number, path: [number, number][], then: Then, events: GameEvent[]): void {
  const plan = planMove(s, rules, id, path, then);
  const step = walkUnit(s, rules, plan, events);
  if (step.trapped) return;
  if (then.type === 'unload') step.trapped = unload(s, rules, plan, then.drops);
  else doFollowUp(s, rules, plan, then, events);
}

const NONE_UNSEEN: ReadonlySet<number> = new Set();

/** Judged before the unit moves: the player chooses with what the army sees then. */
function unseenUnits(s: GameState, rules: Ruleset): ReadonlySet<number> {
  // Without fog only a dived Sub or a hidden Stealth can be unseen.
  if (!s.fog && !s.units.some((u) => u.dived)) return NONE_UNSEEN;
  const vis = actingVision(s, rules, s.current);
  const team = playerAt(s, s.current).team;
  return new Set(s.units.filter((o) => !canSeeUnit(s, vis, team, o)).map((o) => o.id));
}

/** Checks the unit, its path and its destination (every refusal comes before the board changes). */
function planMove(s: GameState, rules: Ruleset, id: number, path: [number, number][], then: Then): PlannedMove {
  const u = unitById(s, id) ?? fail('no such unit');
  if (u.owner !== s.current) fail('not your unit');
  if (u.done) fail('unit already acted');
  if (u.carriedBy !== null) fail('unit is aboard a transport');
  const walk = walkPath(s, rules, u, path);
  if (!walk.ok) fail('invalid path');
  const unseen = walk.trapped || then.type === 'unload' ? unseenUnits(s, rules) : NONE_UNSEEN;
  // Only an enemy the army does not see can be walked into: one it sees makes the path illegal.
  if (walk.blocker && !unseen.has(walk.blocker.id)) fail('path goes through an enemy');
  const last = walk.walked[walk.walked.length - 1];
  const dest: [number, number] = last ?? [u.x, u.y];
  const occupant = s.units.find((o) => o.id !== u.id && o.carriedBy === null && o.x === dest[0] && o.y === dest[1]);
  const moved = walk.walked.length > 0;
  if (occupant && !walk.trapped && then.type !== 'join' && then.type !== 'load' && then.type !== 'engulf') fail('destination occupied');
  if (walk.trapped && then.type !== 'wait') fail('trapped: the unit can only wait');
  return { u, walk, dest, occupant, moved, unseen };
}

/** Moves the unit to its destination: fuel burnt, a capture left behind reset, the unit done. Returns the move's event. */
function walkUnit(s: GameState, rules: Ruleset, { u, walk, dest, moved }: PlannedMove, events: GameEvent[]) {
  if (moved) dropCapture(s, rules, u);
  // Unit_GetFuelUsed: Oozium burns no fuel.
  if (u.type !== 'oozium') u.fuel = Math.max(0, u.fuel - walk.cost * fuelRate(s, rules, u.owner));
  u.x = dest[0];
  u.y = dest[1];
  u.done = true;
  const step = { type: 'moved' as const, unit: u.id, path: walk.walked, trapped: walk.trapped };
  events.push(step);
  return step;
}

/** What the unit does where it stopped (Unload has its own way: it can be cut short). */
function doFollowUp(s: GameState, rules: Ruleset, { u, occupant, moved }: PlannedMove, then: Exclude<Then, { type: 'unload' }>, events: GameEvent[]): void {
  switch (then.type) {
    case 'wait':
      break;
    case 'attack':
      if (moved && unitStats(rules, u.type).minRange > 1) fail('indirect units cannot move and fire');
      attack(s, rules, u, then.x, then.y, events);
      break;
    case 'capture':
      capture(s, rules, u, events);
      break;
    case 'load':
      board(rules, u, occupant ?? fail('no transport there'));
      break;
    case 'join':
      join(s, rules, u, occupant ?? fail('nothing to join'));
      break;
    case 'supply':
      supply(s, rules, u);
      break;
    case 'repair':
      repair(s, rules, u, then.x, then.y);
      break;
    case 'dive':
      if ((u.type !== 'sub' && u.type !== 'stealth') || u.dived) fail('cannot dive');
      u.dived = true;
      break;
    case 'surface':
      if (!u.dived) fail('not dived');
      u.dived = false;
      break;
    case 'explode':
      explode(s, rules, u, events);
      break;
    case 'engulf':
      engulf(s, rules, u, occupant, events);
      break;
    case 'launch':
      launch(s, rules, u, then.x, then.y, events);
      break;
    default:
      fail('unknown follow-up');
  }
}

/** APC and Black Boat: refill every own unit next to it. */
function supply(s: GameState, rules: Ruleset, u: Unit): void {
  if (u.type !== 'apc' && u.type !== 'blackBoat') fail('cannot supply');
  supplyAdjacent(s, rules, u);
}

/** UnitMenu_OoziumHidden / func_020dd89c: the enemy unit there (and its cargo) is destroyed. */
function engulf(s: GameState, rules: Ruleset, u: Unit, occupant: Unit | undefined, events: GameEvent[]): void {
  if (u.type !== 'oozium') fail('cannot engulf');
  const o = occupant && !sameTeam(s, occupant.owner, u.owner) ? occupant : fail('no enemy there');
  const owner = o.owner;
  removeUnit(s, rules, o, events, true);
  if (routed(s, owner)) defeat(s, rules, owner, u.owner, events);
}

function capture(s: GameState, rules: Ruleset, u: Unit, events: GameEvent[]): void {
  if (!unitStats(rules, u.type).captures) fail('this unit cannot capture');
  const t = tileAt(s, u.x, u.y);
  if (!isProperty(t.terrain) || (t.owner !== null && sameTeam(s, t.owner, u.owner))) fail('nothing to capture');
  engageCaptureLuckLock(s, rules, u.x, u.y);
  t.capturePoints -= captureAmount(s, u.owner, shownHp(u.hp));
  // The unit carries its progress, as in the games (DS captureProgress, GBA unit+5): their computer players read it.
  u.capture = rules.general.capturePoints - t.capturePoints;
  if (t.capturePoints <= 0) completeCapture(s, rules, u, t, events);
  else events.push({ type: 'capturing', x: u.x, y: u.y, left: t.capturePoints });
}

/** The property changes hands; taking an HQ (or the last lab of an army without HQ) defeats its owner. */
function completeCapture(s: GameState, rules: Ruleset, u: Unit, t: TileState, events: GameEvent[]): void {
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

/** Load: `u` boards the transport on its destination tile. */
function board(rules: Ruleset, u: Unit, tr: Unit): void {
  const tst = unitStats(rules, tr.type);
  if (tr.owner !== u.owner || !tst.carries?.types.includes(u.type)) fail('cannot board');
  if (tr.cargo.length >= tst.carries.capacity) fail('transport full');
  tr.cargo.push(u.id);
  u.carriedBy = tr.id;
}

/** Join: `u` merges into a unit of the same type (`canJoin`); shown HP over 10 is refunded at its cost. */
function join(s: GameState, rules: Ruleset, u: Unit, o: Unit): void {
  if (!canJoin(s, rules, u, o)) fail('cannot join');
  const st = unitStats(rules, u.type);
  const total = shownHp(o.hp) + shownHp(u.hp);
  if (total > 10) playerAt(s, u.owner).funds += Math.floor(((total - 10) * unitCost(s, rules, u.owner, u.type)) / 10);
  // AW1 (0x08026470) gives the shown HP sum, at most 10; AW2 and Dual Strike add the exact HP.
  o.hp = rules.base === 'aw1' ? Math.min(10, total) * 10 : Math.min(100, o.hp + u.hp);
  o.fuel = Math.min(st.fuel, o.fuel + u.fuel);
  o.ammo = Math.min(st.ammo, o.ammo + u.ammo);
  o.done = true;
  joinGuards(s, rules, u.id, o.id);
  if (rules.base === 'aw1') joinInMoversSlot(s, u, o);
  else s.units = s.units.filter((x) => x.id !== u.id);
}

/**
 * Drops cargo on tiles next to the transport, in order; each dropped unit has acted. A tile held by
 * a unit the army did not see stops there, as in the games (AW1 0x08029A50: the step out is checked like a
 * move, 0x0802FAE8): that unit and the ones after it stay aboard. Returns true when it did.
 */
function unload(s: GameState, rules: Ruleset, { u, unseen }: PlannedMove, drops: { unit: number; x: number; y: number }[]): boolean {
  if (!drops.length) fail('nothing to unload');
  for (const d of drops) {
    const c = (u.cargo.includes(d.unit) && unitById(s, d.unit)) || fail('not carried');
    if (!isAdjacent(u, d.x, d.y) || !inBounds(s, d.x, d.y)) fail('drop tile not adjacent');
    if (tileMoveCost(s, rules, c, u.x, u.y) < 0 || tileMoveCost(s, rules, c, d.x, d.y) < 0) fail('cargo cannot stand there');
    const there = unitAt(s, d.x, d.y);
    if (there) {
      if (!unseen.has(there.id)) fail('drop tile occupied');
      return true;
    }
    c.carriedBy = null;
    c.x = d.x;
    c.y = d.y;
    c.done = true;
    delete c.mapCargo;
    u.cargo = u.cargo.filter((x) => x !== c.id);
  }
  return false;
}

/** Black Boat: resupplies an adjacent own unit and repairs 1 shown HP if the owner can pay a tenth of its cost. */
function repair(s: GameState, rules: Ruleset, u: Unit, x: number, y: number): void {
  if (u.type !== 'blackBoat') fail('cannot repair');
  const o = unitAt(s, x, y);
  if (!o || o.owner !== u.owner || !isAdjacent(u, o.x, o.y)) fail('nothing to repair');
  resupply(rules, o);
  const cost = Math.floor(unitCost(s, rules, u.owner, o.type) / 10);
  const p = playerAt(s, u.owner);
  if (shownHp(o.hp) < 10 && p.funds >= cost) {
    p.funds -= cost;
    o.hp = Math.min(100, (shownHp(o.hp) + 1) * 10);
  }
}

/** Black Bomb: the bomb is gone (not counted as a loss); every unit within 3 tiles loses 50 internal HP, never below 1. */
function explode(s: GameState, rules: Ruleset, u: Unit, events: GameEvent[]): void {
  if (u.type !== 'blackBomb') fail('cannot explode');
  removeUnit(s, rules, u, events, false);
  damageArea(s, u.x, u.y, 3, 50);
}

/**
 * Missile silo: a foot unit on it fires once at any tile; units within 2 tiles lose 30 internal HP, never below 1.
 * On a map with a battle satellite the missile flies to it instead, whatever tile is given (satellite.ts).
 */
function launch(s: GameState, rules: Ruleset, u: Unit, x: number, y: number, events: GameEvent[]): void {
  const t = tileAt(s, u.x, u.y);
  if (t.terrain !== 'silo' || unitStats(rules, u.type).unitClass !== 'foot') fail('no silo here');
  if (!inBounds(s, x, y)) fail('out of the map');
  t.terrain = 'siloUsed';
  if (s.satellite) launchAtSatellite(s, u.owner, events);
  else damageArea(s, x, y, MISSILE_RADIUS, 30);
}
