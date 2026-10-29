import { attackRange, movePoints, pathTo, unitStats, visionRange, type Action, type GameState, type Ruleset, type Unit } from '@awm/engine';
import { readyUnits } from '../options.js';
import { context } from '../context.js';
import { LEVELS } from '../levels.js';
import { bestBuild } from '../build.js';
import { fogSafe, optionsFor, pick } from '../moves.js';
import { newActor, newTurn, STAY, takeable, type Actor, type Outcome, type Plan, type Turn } from './context.js';
import { captureSiteFor, continueCapture, moveAndAttack, moveAndCapture } from './foot.js';
import { tryUsePower } from './power.js';
import { unitOrder } from './profile.js';
import { actByOrder, actByOrderFog, fireInPlace, moveIndirect } from './units.js';

/**
 * The Dual Strike computer player's turn (ai_turn_state.c, ai_turn_run.c,
 * ai_action_queue.c): a fixed table of phases, each running a queue of units
 * through their routine, then the purchases. Endless Wars asks for one
 * action at a time and keeps no memory, so each call replays the table from
 * the start, skipping the units that have acted, and returns the first
 * action a unit decides. Units that choose to stay are taken again by the
 * later phases, as in the original.
 *
 * Not yet ported (step 2c): Ooziums, Black Bombs, Black Boats, transports,
 * the tag swap of AiTurn_RunPowerStep and the purchases (today's build.ts);
 * the units with no routine here play the greedy heuristic of moves.ts.
 */

type Kind = 'foot' | 'direct' | 'indirect' | 'other';

function kindOf(rules: Ruleset, u: Unit): Kind {
  const st = unitStats(rules, u.type);
  if (st.unitClass === 'foot') return 'foot';
  if (st.maxRange === 0 || u.type === 'blackBomb' || u.type === 'oozium') return 'other';
  return st.minRange > 1 ? 'indirect' : 'direct';
}

interface UnitPhase {
  /** Table index (gAiUnitPhases / gAiUnitPhasesFog). */
  index: number;
  take: (t: Turn, u: Unit) => boolean;
  /** Sort key and direction (stable: equal keys keep slot order). */
  key?: (t: Turn, u: Unit) => number;
  descending?: boolean;
  act: (a: Actor) => Outcome;
}

interface PowerPhase {
  index: number;
  power: 'first' | 'middle' | 'last';
}

type Phase = UnitPhase | PowerPhase | { index: number; once: (t: Turn) => void };

const is = (kind: Kind) => (t: Turn, u: Unit) => kindOf(t.rules, u) === kind;
const hp = (_: Turn, u: Unit) => u.hp * 2;
const movement = (t: Turn, u: Unit) => movePoints(t.s, t.rules, u);
const vision = (t: Turn, u: Unit) => visionRange(t.s, t.rules, u);
const maxRange = (t: Turn, u: Unit) => attackRange(t.s, t.rules, u)[1];

/** QueueDirectUnits: escorts (order 4) wait for the foot soldiers, unless they stand on a property to take. */
function directNotEscort(t: Turn, u: Unit): boolean {
  if (!is('direct')(t, u)) return false;
  return unitOrder(t.profile, u) !== 4 || takeable(t, u.y * t.s.width + u.x);
}
const escort = (t: Turn, u: Unit) => is('direct')(t, u) && unitOrder(t.profile, u) === 4;

const capturing = (t: Turn, u: Unit) => is('foot')(t, u) && u.capture > 0;
const clearEscorts = (t: Turn) => t.escorted.clear();

/** gAiUnitPhases without the entries of units not ported yet. */
const CLEAR: Phase[] = [
  { index: 2, power: 'first' },
  { index: 3, take: capturing, act: continueCapture },
  { index: 7, take: is('indirect'), key: maxRange, act: fireInPlace },
  { index: 8, power: 'middle' },
  { index: 9, take: is('foot'), key: hp, descending: true, act: moveAndCapture },
  { index: 10, take: directNotEscort, key: movement, act: actByOrder },
  { index: 11, take: directNotEscort, key: movement, act: actByOrder },
  { index: 12, once: clearEscorts },
  { index: 13, take: is('foot'), key: hp, descending: true, act: moveAndAttack },
  { index: 14, take: escort, key: movement, act: actByOrder },
  { index: 21, take: is('indirect'), key: movement, descending: true, act: moveIndirect },
  { index: 24, take: is('foot'), key: hp, descending: true, act: moveAndAttack },
  { index: 26, power: 'last' },
  { index: 27, take: is('direct'), key: movement, act: actByOrder },
  { index: 28, take: is('indirect'), key: movement, descending: true, act: moveIndirect },
];

/** gAiUnitPhasesFog: direct units attack first by vision, everyone gets more passes. */
const FOG: Phase[] = [
  { index: 2, power: 'first' },
  { index: 3, take: capturing, act: continueCapture },
  { index: 7, take: is('indirect'), key: maxRange, act: fireInPlace },
  { index: 8, power: 'middle' },
  { index: 9, take: is('foot'), key: hp, descending: true, act: moveAndCapture },
  { index: 10, take: is('direct'), key: vision, descending: true, act: actByOrderFog },
  { index: 11, take: directNotEscort, key: vision, act: actByOrder },
  { index: 12, take: directNotEscort, key: vision, act: actByOrder },
  { index: 13, once: clearEscorts },
  { index: 14, take: is('foot'), key: hp, descending: true, act: moveAndAttack },
  { index: 15, take: escort, key: vision, act: actByOrder },
  { index: 22, take: is('indirect'), key: movement, descending: true, act: moveIndirect },
  { index: 26, take: is('indirect'), key: maxRange, act: fireInPlace },
  { index: 27, take: is('direct'), key: vision, act: actByOrder },
  { index: 28, take: is('indirect'), key: movement, descending: true, act: moveIndirect },
  { index: 29, take: is('foot'), key: hp, descending: true, act: moveAndCapture },
  { index: 31, power: 'last' },
  { index: 32, take: is('direct'), key: vision, act: actByOrder },
  { index: 33, take: is('indirect'), key: movement, descending: true, act: moveIndirect },
  { index: 34, take: is('foot'), key: hp, descending: true, act: moveAndAttack },
];

/** The phase's queue: own ready units in slot order, then the stable sort (AiQueue_Sort*). */
function queue(t: Turn, phase: UnitPhase): Unit[] {
  const units = t.s.units.filter((u) => u.owner === t.me && !u.done && u.carriedBy === null && phase.take(t, u));
  const key = phase.key;
  if (!key) return units;
  const keys = new Map(units.map((u) => [u.id, key(t, u) & 0xff]));
  return units.sort((a, b) => (phase.descending ? keys.get(b.id)! - keys.get(a.id)! : keys.get(a.id)! - keys.get(b.id)!));
}

/**
 * Captures already claimed this turn by units that have acted (the original
 * keeps its marks; a replay finds them again): the property a capturer
 * stands on, the site a healthy soldier walks to.
 */
function reclaim(t: Turn): void {
  for (const u of t.s.units) {
    if (u.owner !== t.me || !u.done || u.carriedBy !== null || kindOf(t.rules, u) !== 'foot') continue;
    const idx = u.y * t.s.width + u.x;
    if (u.capture > 0) {
      t.claims[idx]!++;
      continue;
    }
    if (u.hp < 61) continue;
    const site = captureSiteFor(newActor(t, u), false);
    if (site !== null) t.claims[site]!++;
  }
}

/**
 * Whether a power check is already behind us: the first one once any unit
 * has acted, the middle one once a unit of the later phases has (a direct
 * unit, or a foot soldier that moved without starting a capture).
 */
function checkPassed(t: Turn, when: PowerPhase['power']): boolean {
  if (when === 'last') return false;
  return t.s.units.some((u) => {
    if (u.owner !== t.me || !u.done) return false;
    if (when === 'first') return true;
    const kind = kindOf(t.rules, u);
    return kind === 'direct' || (kind === 'foot' && u.capture === 0);
  });
}

function toAction(t: Turn, a: Actor, plan: Plan): Action {
  return fogSafe(t.s, t.rules, { type: 'move', unit: a.u.id, path: pathTo(t.s, a.moves.reach, plan.dest), then: plan.then });
}

/** The table's next action, or null when every unit is done or staying. */
function runPhases(t: Turn): Action | null {
  for (const phase of t.fog ? FOG : CLEAR) {
    if ('once' in phase) phase.once(t);
    else if ('power' in phase) {
      if (checkPassed(t, phase.power)) continue;
      const power = tryUsePower(t, { index: phase.index, first: phase.power === 'first', last: phase.power === 'last' });
      if (power) return power;
    } else {
      for (const u of queue(t, phase)) {
        const a = newActor(t, u);
        const o = phase.act(a);
        if (o && o !== STAY) return toAction(t, a, o);
      }
    }
  }
  return null;
}

/** Units with no Dual Strike routine yet (transports, Black Bombs, Ooziums): the greedy heuristic's move. */
function otherUnits(s: GameState, rules: Ruleset): Action | null {
  const others = readyUnits(s).filter((u) => kindOf(rules, u) === 'other');
  if (!others.length) return null;
  const c = context(s, rules);
  for (const u of others) {
    const choice = pick(c, optionsFor(c, u));
    if (choice) return fogSafe(s, rules, choice.action);
  }
  return fogSafe(s, rules, { type: 'move', unit: others[0]!.id, path: [], then: { type: 'wait' } });
}

/** Today's purchases (build.ts) with no random draw, until step 2c ports AiTurn_RunEndActions. */
function purchase(s: GameState, rules: Ruleset): Action | null {
  const c = { ...context(s, rules, LEVELS.normal), rand: () => 0 };
  for (let i = 0; i < s.tiles.length; i++) {
    if (s.tiles[i]!.owner !== s.current) continue;
    const build = bestBuild(c, i % s.width, Math.floor(i / s.width));
    if (build) return build;
  }
  return null;
}

/** The next action of the Dual Strike style computer player (the "normal" level). */
export function dsNextAction(s: GameState, rules: Ruleset): Action {
  const t = newTurn(s, rules);
  reclaim(t);
  const action = runPhases(t) ?? otherUnits(s, rules) ?? purchase(s, rules);
  if (action) return action;
  // Front half of a tag power done: the partner takes over with every unit ready.
  return s.players[s.current]!.tagHalf === 'front' ? { type: 'swap' } : { type: 'endTurn' };
}
