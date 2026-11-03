import { cloneData, movePoints, pathTo, powerIndex, tileIndex, type Action, type GameState, type Ruleset, type Unit } from '@awm/engine';
import { STAY, type Outcome } from '../ds/context.js';
import { dsUnitAction, fogSafe } from '../ds/turn.js';
import { gbaPurchase } from './build.js';
import { aiClass, newActor, newTurn, type Actor, type GbaGame, type Turn } from './context.js';
import { footGoal } from './foot.js';
import { escortGoal, propertyGoal, searchFlood } from './modes.js';
import { phasesOf, type UnitPhase } from './phases.js';
import { tryUsePower } from './power.js';
import { askRide } from './ride.js';
import { serviceStep } from './service.js';

/**
 * The GBA computer player's turn (sub_0806171C; AW1 0x080681AC), for AW1 and
 * AW2 maps at the Normal level: the phase table, each phase running a queue
 * of units through its handler, then the purchases. Endless Wars asks for one
 * action at a time and keeps no memory, so each call replays the table from
 * the start, skipping the units that have acted, and returns the first
 * action a unit decides, as ds/turn.ts does. A unit whose evaluation ends
 * without an action (a wait on its own tile, modes.md § 0) stays available
 * to the later phases, as in the original.
 *
 * Still borrowed from the Dual Strike player (ds/, design.md § 9): the
 * landers (`dsUnitAction` on a copy where only they can act).
 */

/** sub_0805D344: the phase's units that have not acted, the most CO-adjusted movement first, slot order among equals (stable sort). */
function queue(t: Turn, phase: UnitPhase): Unit[] {
  const units = t.s.units.filter((u) => u.owner === t.me && !u.done && u.carriedBy === null && phase.take(t, u));
  const move = new Map(units.map((u) => [u.id, movePoints(t.s, t.rules, u)]));
  return units.sort((a, b) => move.get(b.id)! - move.get(a.id)!);
}

/**
 * The counters of the units that already acted this turn (soldiers' and mode
 * 3 property claims, escorts, ride requests): the original keeps them from its earlier
 * decisions; the replay finds each choice again from where the unit now
 * stands, in slot order.
 */
function reclaim(t: Turn): void {
  for (const u of t.s.units) {
    if (u.owner !== t.me || !u.done || u.carriedBy !== null) continue;
    const cls = aiClass(t.rules, u.type);
    if (cls === 'foot' && u.capture > 0) {
      t.claims.foot[tileIndex(t.s, u.x, u.y)]!++;
      continue;
    }
    const a = newActor(t, u, 0);
    if (cls === 'foot') {
      const plane = searchFlood(a);
      const goal = footGoal(a, plane, true);
      if (goal >= 0) askRide(a, goal, plane);
    }
    else if ((cls === 'direct' || cls === 'indirect') && a.mode === 3) propertyGoal(a, searchFlood(a), true);
    else if (cls === 'direct' && a.mode === 2) escortGoal(a, searchFlood(a), true);
  }
}

/** The first power check is behind us once any own unit has acted this turn. */
const firstPassed = (t: Turn) => t.s.units.some((u) => u.owner === t.me && u.done);

/** The landers' moves of the Dual Strike player (stand-in until sub_0805E160 is ported), on a copy where every other own unit has acted. */
function borrowedLanderMove(t: Turn): Action | null {
  const carriers = (u: Unit) => aiClass(t.rules, u.type) === 'lander';
  if (!t.s.units.some((u) => u.owner === t.me && !u.done && u.carriedBy === null && carriers(u))) return null;
  const copy: GameState = cloneData(t.s);
  for (const u of copy.units) if (u.owner === t.me && u.carriedBy === null && !carriers(u)) u.done = true;
  const a = dsUnitAction(copy, t.rules, { noPowers: true });
  return a?.type === 'move' ? a : null;
}

function toAction(a: Actor, o: Outcome): Action | null {
  if (!o || o === STAY) return null;
  return fogSafe(a.t.s, a.t.rules, { type: 'move', unit: a.u.id, path: pathTo(a.t.s, a.moves.reach, o.dest), then: o.then });
}

/** sub_0805D438 for one unit: its roll, the service pre-step, then the phase handler; null when it does nothing. */
function evaluate(t: Turn, phase: UnitPhase, u: Unit): Action | null {
  const a = newActor(t, u, phase.index);
  return toAction(a, serviceStep(a) ?? phase.act(a));
}

/** The table's next action, or null when every unit is done or staying. */
function runPhases(t: Turn): Action | null {
  const pass = powerIndex(t.s.players[t.me]!.powerState);
  for (const phase of phasesOf(t)) {
    if ('power' in phase) {
      if (phase.power === 'first' && firstPassed(t)) continue;
      const power = tryUsePower(t, phase.power, phase.index, pass);
      if (power) return power;
    } else if ('clearEscorts' in phase) {
      t.claims.escort.clear();
    } else if ('landers' in phase) {
      const move = borrowedLanderMove(t);
      if (move) return move;
    } else {
      for (const u of queue(t, phase)) {
        const action = evaluate(t, phase, u);
        if (action) return action;
      }
    }
  }
  return null;
}

/** The next action of the GBA computer player whose turn it is: a power, a unit's move, a purchase, and finally End turn. */
export function gbaNextAction(s: GameState, rules: Ruleset, game: GbaGame): Action {
  const t = newTurn(s, rules, game);
  reclaim(t);
  return runPhases(t) ?? gbaPurchase(t) ?? { type: 'endTurn' };
}
