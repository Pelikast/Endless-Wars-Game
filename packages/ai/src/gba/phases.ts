import type { Unit } from '@awm/engine';
import { firstOf, type Outcome } from '../ds/context.js';
import { pickAttack } from './attack.js';
import { aiClass, fires, type Actor, type AiClass, type GbaGame, type Turn } from './context.js';
import { captureRoutine, soldierStep } from './foot.js';
import { landerStep } from './lander.js';
import { runMode } from './modes.js';
import type { Check } from './power.js';
import { apcRun, guard } from './service.js';
import { emptyTransport, loadedTransport, unload } from './transport.js';

/**
 * The phase tables of the GBA computer player's turn (turn.md § 2): AW2
 * gUnknown_085766E8 (20 entries) and gUnknown_08576738 (26, fog), AW1
 * 0x083B7AF8 (19) and 0x083B7B44 (25). Each unit phase queues the army's
 * units of one AI class that have not acted, the most movement first.
 */

export interface UnitPhase {
  index: number;
  take: (t: Turn, u: Unit) => boolean;
  act: (a: Actor) => Outcome;
  /** The queue keeps slot order: the phase's starter does not call the sort. */
  unsorted?: true;
}

export type Phase =
  | UnitPhase
  | { index: number; power: Check }
  /** sub_0805CDF0: clear the escort counters (gUnknown_03004730). */
  | { index: number; clearEscorts: true };

const ofClass = (cls: AiClass) => (t: Turn, u: Unit) => aiClass(t.rules, u.type) === cls;
const air = (_: Turn, u: Unit) => u.type === 'fighter' || u.type === 'bomber';

/** sub_0805DB0C: guard, then fire only when `row[0] > roll` or a CO power runs. */
function indirectFire(a: Actor): Outcome {
  const fire = fires(a);
  return firstOf([() => guard(a), () => (fire ? pickAttack(a) : null)]);
}

/** sub_0805DB50: guard, attack, mode move. */
const directStep = (a: Actor): Outcome => firstOf([() => guard(a), () => pickAttack(a), () => runMode(a)]);

const foot: UnitPhase = { index: 1, take: ofClass('foot'), act: captureRoutine };
const fire = (index: number): UnitPhase => ({ index, take: ofClass('indirect'), act: indirectFire });
const airPhase = (index: number): UnitPhase => ({ index, take: air, act: directStep });
const direct = (index: number): UnitPhase => ({ index, take: ofClass('direct'), act: directStep });
const indirectMove = (index: number): UnitPhase => ({ index, take: ofClass('indirect'), act: runMode });
/** Phases 10-12 (sub_0805CE50, sub_0805CFBC, sub_0805D078): APCs and T-Copters, empty, dropping, loaded. */
const transports = (from: number): Phase[] => [
  { index: from, take: ofClass('transport'), act: emptyTransport },
  { index: from + 1, take: ofClass('transport'), act: unload },
  { index: from + 2, take: ofClass('transport'), act: loadedTransport },
];
/** Phases 14 and 15 (sub_0805D1F0, twice): the Landers (AI class 6). */
const landers = (from: number): UnitPhase[] => [from, from + 1].map((index) => ({ index, take: ofClass('lander'), act: landerStep }));
/** The APC's supply run (sub_0805D2A0, type 7 only). */
const apcPhase = (index: number): UnitPhase => ({ index, take: (_t, u) => u.type === 'apc', act: apcRun });

/** AW2 phases 0-16, common to both tables (phase 2, AI class 3, has no unit). */
const AW2_HEAD: Phase[] = [
  { index: 0, power: 'first' },
  foot,
  fire(3),
  { index: 4, power: 'middle' },
  airPhase(5),
  direct(6),
  direct(7),
  { index: 8, clearEscorts: true },
  { index: 9, take: ofClass('foot'), act: soldierStep },
  ...transports(10),
  indirectMove(13),
  ...landers(14),
  apcPhase(16),
];

/**
 * AW1's starters that skip SortAiUnitQueue: the soldiers' (StartAiFootSoldierPhase 0x08063D1C; the capture phase,
 * QueueUnitsForCapture, does sort), the Landers' (StartAiLanderPhase) and the APC's (StartAiApcSupplyPhase).
 */
const slotOrder = (p: UnitPhase): UnitPhase => ({ ...p, unsorted: true });

/** AW1 phases 0-15: one power check fewer. */
const AW1_HEAD: Phase[] = [
  { index: 0, power: 'first' },
  foot,
  fire(3),
  airPhase(4),
  direct(5),
  direct(6),
  { index: 7, clearEscorts: true },
  slotOrder({ index: 8, take: ofClass('foot'), act: soldierStep }),
  ...transports(9),
  indirectMove(12),
  ...landers(13).map(slotOrder),
  slotOrder(apcPhase(15)),
];

const TABLES: Record<GbaGame, { clear: Phase[]; fog: Phase[] }> = {
  aw2: {
    clear: [...AW2_HEAD, { index: 17, power: 'last' }, direct(18)],
    fog: [...AW2_HEAD, fire(17), airPhase(18), direct(19), indirectMove(20), { index: 21, power: 'last' }, airPhase(22), direct(23), indirectMove(24)],
  },
  aw1: {
    clear: [...AW1_HEAD, { index: 16, power: 'last' }, direct(17)],
    fog: [...AW1_HEAD, fire(16), airPhase(17), direct(18), indirectMove(19), { index: 20, power: 'last' }, airPhase(21), direct(22), indirectMove(23)],
  },
};

export const phasesOf = (t: Turn): Phase[] => (t.fog ? TABLES[t.game].fog : TABLES[t.game].clear);
