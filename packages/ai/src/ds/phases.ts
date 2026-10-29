import { attackRange, canUsePower, movePoints, unitStats, visionRange, type Ruleset, type Unit } from '@awm/engine';
import { orderOf, takeable, type Actor, type Outcome, type Turn } from './context.js';
import { continueCapture, moveAndAttack, moveAndCapture } from './foot.js';
import { actBlackBoat, actSeaTransport } from './sea.js';
import { actOozium, explodeBlackBomb, moveBlackBomb } from './special.js';
import { actEmptyTransport, actLoadedTransport, claimCaptureTargets, releaseCaptureClaims, unloadTransport } from './transport.js';
import { actByOrder, actByOrderFog, fireInPlace, moveIndirect } from './units.js';

/**
 * The phase tables of the Dual Strike computer player's turn
 * (gAiUnitPhases, gAiUnitPhasesFog in ai_data_02161a64.c, the queue
 * functions of ai_action_queue.c): which units each phase takes, in which
 * order, and the routine it runs on them.
 */

/** The AI class of a unit: foot, direct, indirect, land transport, sea transport, or a routine of its own. */
type Kind = 'foot' | 'direct' | 'indirect' | 'transport' | 'sea' | 'blackBomb' | 'oozium';

export function kindOf(rules: Ruleset, u: Unit): Kind {
  switch (u.type) {
    case 'apc':
    case 'tCopter':
      return 'transport';
    case 'lander':
    case 'blackBoat':
      return 'sea';
    case 'blackBomb':
    case 'oozium':
      return u.type;
  }
  const st = unitStats(rules, u.type);
  if (st.unitClass === 'foot') return 'foot';
  return st.minRange > 1 ? 'indirect' : 'direct';
}

export interface UnitPhase {
  /** Table index (gAiUnitPhases / gAiUnitPhasesFog). */
  index: number;
  take: (t: Turn, u: Unit) => boolean;
  /** Sort key and direction (stable: equal keys keep slot order). */
  key?: (t: Turn, u: Unit) => number;
  descending?: boolean;
  act: (a: Actor) => Outcome;
}

export interface PowerPhase {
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
  return orderOf(t, u) !== 4 || takeable(t, u.y * t.s.width + u.x);
}
const escort = (t: Turn, u: Unit) => is('direct')(t, u) && orderOf(t, u) === 4;
const capturing = (t: Turn, u: Unit) => is('foot')(t, u) && u.capture > 0;
const emptyTransport = (t: Turn, u: Unit) => is('transport')(t, u) && !u.cargo.length;
const loadedTransport = (t: Turn, u: Unit) => is('transport')(t, u) && u.cargo.length > 0;
/** QueueBlackBombsForEagle: Eagle in front with his Super ready (his bombs move before the Lightning Strike). */
const eagleBomb = (t: Turn, u: Unit) => {
  const p = t.s.players[t.me]!;
  return is('blackBomb')(t, u) && !!p.co?.id.endsWith(':eagle') && canUsePower(t.s, t.rules, t.me, 'superPower');
};
const clearEscorts = (t: Turn) => t.escorted.clear();
const blackBoat = (_: Turn, u: Unit) => u.type === 'blackBoat';
/** AiQueue_SortBlackBoats: the freest boats first. */
const freeSlots = (_: Turn, u: Unit) => 2 - Math.min(2, u.cargo.length);
/** AiQueue_SortSeaTransports: boats on a shore first, then empty, full, half full. */
const seaOrder = (t: Turn, u: Unit) => {
  const terrain = t.s.tiles[u.y * t.s.width + u.x]!.terrain;
  const load = u.cargo.length === 0 ? 2 : u.cargo.length >= 2 ? 1 : 0;
  return load + (terrain === 'port' || terrain === 'shoal' ? 3 : 0);
};

const OOZE: Phase[] = [
  { index: 0, take: is('oozium'), act: actOozium },
  { index: 1, take: is('oozium'), act: actOozium },
  { index: 2, power: 'first' },
  { index: 3, take: capturing, act: continueCapture },
  { index: 4, take: is('blackBomb'), act: explodeBlackBomb },
  { index: 6, take: blackBoat, key: freeSlots, descending: true, act: actBlackBoat },
];

/** Phases 22-23 (23-24 in fog): Landers and Black Boats. */
const seaTransports = (from: number): Phase[] => [
  { index: from, take: is('sea'), key: seaOrder, descending: true, act: actSeaTransport },
  { index: from + 1, take: is('sea'), key: seaOrder, descending: true, act: actSeaTransport },
];

/** Phases 15-20: capture claims and land transports (one index later in fog). */
const transports = (from: number): Phase[] => [
  { index: from, once: claimCaptureTargets },
  { index: from + 1, take: emptyTransport, key: movement, act: actEmptyTransport },
  { index: from + 2, once: releaseCaptureClaims },
  { index: from + 4, take: loadedTransport, key: movement, act: unloadTransport },
  { index: from + 5, take: loadedTransport, key: movement, act: actLoadedTransport },
];

/**
 * gAiUnitPhases. Not taken: 5 (AI class 3, no unit has it), 18
 * (AiTurn_BuildCaptureMap, worked out where it is read).
 */
export const CLEAR: Phase[] = [
  ...OOZE,
  { index: 7, take: is('indirect'), key: maxRange, act: fireInPlace },
  { index: 8, power: 'middle' },
  { index: 9, take: is('foot'), key: hp, descending: true, act: moveAndCapture },
  { index: 10, take: directNotEscort, key: movement, act: actByOrder },
  { index: 11, take: directNotEscort, key: movement, act: actByOrder },
  { index: 12, once: clearEscorts },
  { index: 13, take: is('foot'), key: hp, descending: true, act: moveAndAttack },
  { index: 14, take: escort, key: movement, act: actByOrder },
  ...transports(15),
  { index: 21, take: is('indirect'), key: movement, descending: true, act: moveIndirect },
  ...seaTransports(22),
  { index: 24, take: is('foot'), key: hp, descending: true, act: moveAndAttack },
  { index: 25, take: eagleBomb, act: moveBlackBomb },
  { index: 26, power: 'last' },
  { index: 27, take: is('direct'), key: movement, act: actByOrder },
  { index: 28, take: is('indirect'), key: movement, descending: true, act: moveIndirect },
  { index: 29, take: is('blackBomb'), act: explodeBlackBomb },
  { index: 30, take: is('blackBomb'), act: moveBlackBomb },
];

/** gAiUnitPhasesFog: direct units attack first by vision, everyone gets more passes. */
export const FOG: Phase[] = [
  ...OOZE,
  { index: 7, take: is('indirect'), key: maxRange, act: fireInPlace },
  { index: 8, power: 'middle' },
  { index: 9, take: is('foot'), key: hp, descending: true, act: moveAndCapture },
  { index: 10, take: is('direct'), key: vision, descending: true, act: actByOrderFog },
  { index: 11, take: directNotEscort, key: vision, act: actByOrder },
  { index: 12, take: directNotEscort, key: vision, act: actByOrder },
  { index: 13, once: clearEscorts },
  { index: 14, take: is('foot'), key: hp, descending: true, act: moveAndAttack },
  { index: 15, take: escort, key: vision, act: actByOrder },
  ...transports(16),
  { index: 22, take: is('indirect'), key: movement, descending: true, act: moveIndirect },
  ...seaTransports(23),
  { index: 25, take: is('blackBomb'), act: explodeBlackBomb },
  { index: 26, take: is('indirect'), key: maxRange, act: fireInPlace },
  { index: 27, take: is('direct'), key: vision, act: actByOrder },
  { index: 28, take: is('indirect'), key: movement, descending: true, act: moveIndirect },
  { index: 29, take: is('foot'), key: hp, descending: true, act: moveAndCapture },
  { index: 30, take: eagleBomb, act: moveBlackBomb },
  { index: 31, power: 'last' },
  { index: 32, take: is('direct'), key: vision, act: actByOrder },
  { index: 33, take: is('indirect'), key: movement, descending: true, act: moveIndirect },
  { index: 34, take: is('foot'), key: hp, descending: true, act: moveAndAttack },
  { index: 35, take: is('blackBomb'), act: explodeBlackBomb },
  { index: 36, take: is('blackBomb'), act: moveBlackBomb },
];
