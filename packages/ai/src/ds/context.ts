import {
  canSeeUnit,
  fuelRate,
  isProperty,
  movePoints,
  sameTeam,
  tileIndex,
  unitStats,
  visibleTiles,
  type GameState,
  type Ruleset,
  type Then,
  type Unit,
  type UnitStats,
} from '@awm/engine';
import { destinations, type Moves, type View } from '../options.js';
import { profileFor, roll, staysHome, unitOrder, unitProfile, type Profile, type UnitProfile } from './profile.js';

/** What one Dual Strike style decision knows: the turn (AiTurnState) and the acting unit. */

export interface Turn {
  s: GameState;
  rules: Ruleset;
  me: number;
  view: View;
  /** Fog or rain: the phase table and some routines change (AiTurn_RunPhase). */
  fog: boolean;
  profile: Profile;
  /** Capture claims per tile (unk_6088 claimCount), cleared each turn. */
  claims: Int16Array;
  /** Units that chose to stay on their tile (unk_08_7). */
  stayed: Set<number>;
  /** Foot units an escort already goes to (gAiTransportsSentToUnit). */
  escorted: Set<number>;
  /** Player owns a port or a ship (domainsOwn & SEA): limits the search range of ground units. */
  ownSea: boolean;
  /** Per enemy unit id: the tiles its direct fire reaches, for every actor of the decision. */
  enemyFire: Map<number, Set<number>>;
}

export interface Threat {
  /** Biggest direct hit and sum of indirect fire per tile, in internal HP (u8). */
  max: Uint8Array;
  sum: Uint8Array;
}

interface StepFlags {
  /** AI_STEP_NO_ADJUST: a wait stays a wait. */
  noAdjust: boolean;
  /** AI_STEP_IGNORE_TERRAIN: terrain stars do not count when picking the safest tile. */
  ignoreTerrain: boolean;
  /** AI_STEP_ATTACK_DONE: second pass of HeadForCaptureSite (claimed sites allowed). */
  attackDone: boolean;
  /** AI_TARGET_FLAGS->unk_1: servicing, own factories of its kind are fine to stop on. */
  servicing: boolean;
}

export interface Actor {
  t: Turn;
  u: Unit;
  st: UnitStats;
  prof: UnitProfile;
  order: number;
  stayHome: boolean;
  moves: Moves;
  /** Movement this turn, capped by fuel (gAiTurnState->unk_05). */
  usable: number;
  threat: Threat;
  /** The unit's draw for the original's tie-breaks (gAiTurnState->roll). */
  roll: number;
  step: StepFlags;
}

/** What a step decided: the tile the unit ends on and what it does there. */
export interface Plan {
  dest: number;
  then: Then;
}

/** A step's result: a plan, STAY (the unit waits where it is: decided, no action) or null (next step). */
export const STAY = 'stay';
export type Outcome = Plan | typeof STAY | null;

/** The first step that decides wins (AiUnit_PerformAction's longjmp). */
export function firstOf(steps: (() => Outcome)[]): Outcome {
  for (const step of steps) {
    const o = step();
    if (o) return o;
  }
  return null;
}

export function newTurn(s: GameState, rules: Ruleset): Turn {
  const me = s.current;
  const p = s.players[me]!;
  const view: View = { team: p.team, vis: visibleTiles(s, rules, p.team) };
  const ownSea =
    s.tiles.some((t) => t.owner === me && t.terrain === 'port') ||
    s.units.some((u) => u.owner === me && unitStats(rules, u.type).unitClass === 'navy');
  return {
    s, rules, me, view, fog: s.fog || s.weather === 'rain', profile: profileFor(p.co, p.powerState !== 'none' || p.tagHalf === 'back'), claims: new Int16Array(s.width * s.height),
    stayed: new Set(), escorted: new Set(), ownSea, enemyFire: new Map(),
  };
}

/** Movement this turn: the unit's move points capped by its fuel (Unit_GetUsableMovement). */
export function usableMovement(s: GameState, rules: Ruleset, u: Unit): number {
  if (u.type === 'oozium') return movePoints(s, rules, u);
  return Math.min(movePoints(s, rules, u), Math.floor(u.fuel / fuelRate(s, rules, u.owner)));
}

const NO_THREAT = (n: number): Threat => ({ max: new Uint8Array(n), sum: new Uint8Array(n) });

/** AiTurn_RunQueue's per-unit setup: profile row, reach, draw, cleared step flags; threat maps start empty. */
export function newActor(t: Turn, u: Unit): Actor {
  const { s, rules, profile } = t;
  return {
    t, u, st: unitStats(rules, u.type), prof: unitProfile(profile, u.type), order: unitOrder(profile, u), stayHome: staysHome(profile, u),
    moves: destinations(s, rules, u, t.view), usable: usableMovement(s, rules, u), threat: NO_THREAT(s.tiles.length),
    roll: roll(s.day, u.id), step: { noAdjust: false, ignoreTerrain: false, attackDone: false, servicing: false },
  };
}

/** Ai_ClearThreatMaps: every tile safe. */
export function clearThreat(a: Actor): void {
  a.threat = NO_THREAT(a.t.s.tiles.length);
}

export const tileOf = (a: Actor) => tileIndex(a.t.s, a.u.x, a.u.y);
export const isEnemy = (t: Turn, u: Unit) => !sameTeam(t.s, u.owner, t.me);

/** The enemy units the team sees, in slot order. */
export function visibleEnemies(t: Turn): Unit[] {
  return t.s.units.filter((u) => u.carriedBy === null && isEnemy(t, u) && canSeeUnit(t.s, t.view.vis, t.view.team, u));
}

/** Map_IsCapturableByActingUnit: a property the acting team does not own (neutral or enemy alike). */
export function takeable(t: Turn, idx: number): boolean {
  const tile = t.s.tiles[idx]!;
  return isProperty(tile.terrain) && (tile.owner === null || !sameTeam(t.s, tile.owner, t.me));
}

/** Unit_CanRepairAt: a property of the unit's own army where its type repairs. */
export function canRepairAt(t: Turn, u: Unit, idx: number): boolean {
  const tile = t.s.tiles[idx]!;
  return tile.owner === u.owner && unitStats(t.rules, u.type).repairOn.includes(tile.terrain);
}
