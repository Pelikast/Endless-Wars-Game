import {
  canSeeUnit,
  fuelRate,
  isProperty,
  movePoints,
  powerIndex,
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
import { POWER_ROLL, profileFor, rollsFar, unitOrder, unitProfile, type Profile, type UnitProfile } from './profile.js';
import { gameSeed, turnSeed, turnStream, unitStream, type DsRng } from './random.js';

/** What one Dual Strike style decision knows: the turn (AiTurnState) and the acting unit. */

/**
 * Player.aiBehaviour (AI_BEHAVIOUR_STRIKE 0 ... DEFENSE 3). Dual Strike sets
 * it from a menu, not from the map (Players_ApplyBattleSetup: General for the
 * computer's armies unless the player picked another tactic in the versus
 * setup); Endless Wars lets the level choose it.
 */
export type AiBehaviour = 'strike' | 'assault' | 'general' | 'defense';

/**
 * What a level sets besides the behaviour (levels.ts): Easy's handicaps, each
 * one of Dual Strike's own steps left out; and the seed of a search's playout.
 */
export interface DsOptions {
  /** The game's seed, for a copy whose generator is not the game's own (a search's playout draws its own luck, search.ts). */
  game?: number;
  /** No power checks (AiPlayer_TryUsePower never runs). */
  noPowers?: boolean;
  /** Purchases only by the infantry step and the general pick (AiTurn_RunEndActions steps 6 and 9). */
  plainBuys?: boolean;
  /** Dearest unit the general pick may buy, in funds (as if the profile denied the dearer ones, AiProfile_AllowsBuild). */
  maxBuyCost?: number;
}

export interface Turn {
  s: GameState;
  rules: Ruleset;
  me: number;
  behaviour: AiBehaviour;
  options: DsOptions;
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
  /** The floods' caches (range.ts): move cost per tile by owner and type, the unit the team sees on each tile. */
  moveCosts: Map<string, Int16Array>;
  seen: (Unit | undefined)[] | null;
  /** The game's seed (a unit's lifelong draws) and the turn's (every other draw), see random.ts. */
  game: number;
  seed: number;
  /** gAiTurnState->roll as the power checks and purchases find it: the last queued unit's. */
  lastRoll: number;
  /** Own foot soldiers that search far (unk_0c_4), by id, worked out once per decision. */
  footRange: Map<number, boolean> | null;
  /** MapUnit.transportWanted (1: an APC, 2: a T-Copter or boat) as this decision has worked it out, by unit id. */
  wishes: Map<number, number>;
  /** Foot soldiers finishing a capture this turn that still want a ride, and the site each claimed (unk_0c_5, aiTarget). */
  finishers: Map<number, number>;
}

export interface Threat {
  /** Biggest direct hit and sum of indirect fire per tile, in internal HP (u8). */
  max: Uint8Array;
  sum: Uint8Array;
}

/** What the last attack estimate simulated (MAP_STATE->combatants, read again by some pickers). */
export interface Simulation {
  /** HP lost by the attacker (counterattack) and by the defender. */
  attLost: number;
  defLost: number;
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
  /** The phase that took the unit (gAiTurnState->phase): Eagle's danger rule reads it. */
  phase: number;
  st: UnitStats;
  prof: UnitProfile;
  order: number;
  /** MapUnit.unk_0c_4: searches the whole x10 range rather than x4 (AiUnit_GetSearchMovement). */
  roamsFar: boolean;
  moves: Moves;
  /** Movement this turn, capped by fuel (gAiTurnState->unk_05). */
  usable: number;
  threat: Threat;
  /** The unit's stream: its roll, then the luck of its attack estimates. */
  rng: DsRng;
  /** The unit's roll for the original's tie-breaks (gAiTurnState->roll, 0-99 or 157-255). */
  roll: number;
  /**
   * FindAttackTile's tie-break: the original takes the frame counter's
   * parity, fixed while one unit decides; here a bit of the unit's roll draw.
   */
  laterOnTies: boolean;
  /** The last attack estimate's battle. */
  sim: Simulation | null;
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

/**
 * AiProfile_Build's roll of the danger limits: Defense always the most
 * careful (0), Assault the boldest (100), as are a running power and the back
 * half of a tag power; otherwise the turn's draw (drawn in every case, as the
 * original does).
 */
function limitsRoll(p: GameState['players'][number], behaviour: AiBehaviour, draw: number): number {
  if (behaviour === 'defense') return 0;
  if (behaviour === 'assault' || p.powerState !== 'none' || p.tagHalf === 'back') return POWER_ROLL;
  return draw;
}

export function newTurn(s: GameState, rules: Ruleset, behaviour: AiBehaviour = 'general', options: DsOptions = {}): Turn {
  const me = s.current;
  const p = s.players[me]!;
  const view: View = { team: p.team, vis: visibleTiles(s, rules, p.team) };
  const ownSea =
    s.tiles.some((t) => t.owner === me && t.terrain === 'port') ||
    s.units.some((u) => u.owner === me && unitStats(rules, u.type).unitClass === 'navy');
  const game = options.game ?? gameSeed(s);
  const seed = turnSeed(s, game);
  const draws = turnStream(seed);
  const limits = limitsRoll(p, behaviour, draws.range(0, 100));
  return {
    s, rules, me, behaviour, options, view, fog: s.fog || s.weather === 'rain', profile: profileFor(p.co, s.aiProfileSet, limits), claims: new Int16Array(s.width * s.height),
    stayed: new Set(), escorted: new Set(), ownSea, enemyFire: new Map(), moveCosts: new Map(), seen: null, game, seed, lastRoll: draws.roll(), footRange: null,
    wishes: new Map(), finishers: new Map(),
  };
}

/**
 * Which own foot soldiers search far (AiBuild_BuyAtSite): the first ones fill
 * the far quota, the next the near one, the rest roll like other units; a
 * soldier its map sets (unk_0c_4 of Map_PlacePredeployedUnits) keeps its own
 * and counts toward the quotas, as Ai_CountFootUnitsByUnk0c4 counts it. The
 * original fixes it at purchase; here the living soldiers are counted in id
 * (purchase) order, so a death can shift a later soldier's range.
 */
function footRanges(t: Turn): Map<number, boolean> {
  const [nearQuota = 0, farQuota = 0] = t.profile.flags;
  const out = new Map<number, boolean>();
  let far = 0;
  let near = 0;
  for (const u of [...t.s.units].sort((x, y) => x.id - y.id)) {
    if (u.owner !== t.me || unitStats(t.rules, u.type).unitClass !== 'foot') continue;
    let roams: boolean;
    if (u.aiRoamsFar !== undefined) roams = u.aiRoamsFar;
    else if (far < farQuota) roams = true;
    else if (near < nearQuota) roams = false;
    else roams = rollsFar(t.profile, u, t.game);
    if (roams) far++;
    else near++;
    out.set(u.id, roams);
  }
  return out;
}

/** MapUnit.unk_0c_4: as the map sets it, else foot soldiers by quota, unarmed units always far, others by their roll. */
export function roamsFar(t: Turn, u: Unit, st: UnitStats): boolean {
  if (st.unitClass === 'foot') return (t.footRange ??= footRanges(t)).get(u.id) ?? true;
  if (u.aiRoamsFar !== undefined) return u.aiRoamsFar;
  return st.maxRange === 0 || rollsFar(t.profile, u, t.game);
}

/** The standing order of a unit: its map's (Map_PlacePredeployedUnits), else drawn once for its life (profile.ts). */
export const orderOf = (t: Turn, u: Unit) => u.aiOrder ?? unitOrder(t.profile, t.rules, u, t.game);

/** Movement this turn: the unit's move points capped by its fuel (Unit_GetUsableMovement). */
export function usableMovement(s: GameState, rules: Ruleset, u: Unit): number {
  if (u.type === 'oozium') return movePoints(s, rules, u);
  return Math.min(movePoints(s, rules, u), Math.floor(u.fuel / fuelRate(s, rules, u.owner)));
}

const NO_THREAT = (n: number): Threat => ({ max: new Uint8Array(n), sum: new Uint8Array(n) });

/**
 * AiTurn_RunQueue's per-unit setup for a unit taken by phase `phase`:
 * profile row, reach, its stream and roll, cleared step flags; threat maps
 * start empty.
 */
export function newActor(t: Turn, u: Unit, phase = 0): Actor {
  const { s, rules, profile } = t;
  const st = unitStats(rules, u.type);
  const rng = unitStream(t.seed, phase, powerIndex(s.players[t.me]!.powerState), u.id);
  const roll = rng.roll();
  return {
    t, u, phase, st, prof: unitProfile(profile, u.type), order: orderOf(t, u), roamsFar: roamsFar(t, u, st),
    moves: destinations(s, rules, u, t.view), usable: usableMovement(s, rules, u), threat: NO_THREAT(s.tiles.length),
    rng, roll, laterOnTies: ((rng.state >>> 16) & 1) === 0, sim: null, step: { noAdjust: false, ignoreTerrain: false, attackDone: false, servicing: false },
  };
}

/** Ai_ClearThreatMaps: every tile safe. */
export function clearThreat(a: Actor): void {
  a.threat = NO_THREAT(a.t.s.tiles.length);
}

/** The front CO is Dual Strike's `id` (CoId); an AW1 or AW2 CO of the same name counts, as its profile does. */
export const frontCoIs = (t: Turn, id: string) => t.s.players[t.me]!.co?.id === id;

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
