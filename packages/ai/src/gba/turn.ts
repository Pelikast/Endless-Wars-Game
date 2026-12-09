import { movePoints, pathTo, playerAt, powerIndex, tileIndex, type Action, type GameState, type Ruleset, type Unit } from '@awm/engine';
import { STAY, type Outcome } from '../ds/context.js';
import type { LevelOptions } from '../level-options.js';
import { fogSafe } from '../ds/turn.js';
import { gbaPurchase } from './build.js';
import { aiClass, newActor, newTurn, type Actor, type GbaGame, type Turn } from './context.js';
import { waitsForLander } from './fallback.js';
import { footGoal, noGoalRequest } from './foot.js';
import { FALLBACK, modeGoal, searchFlood, wakeGoal } from './modes.js';
import { phasesOf, type UnitPhase } from './phases.js';
import { tryUsePower } from './power.js';
import { askRide, LANDER_RIDE } from './ride.js';
import { serviceStep } from './service.js';

/**
 * The GBA computer player's turn (sub_0806171C; AW1 0x080681AC), for AW1 and
 * AW2 maps (Normal, and Easy and Hard through their options): the phase
 * table, each phase running a queue of units through its handler, then the
 * purchases. Endless Wars asks for one action at a time and keeps no memory,
 * so each call replays the table from the start, skipping the units that have
 * acted, and returns the first action a unit decides, as ds/turn.ts does. A
 * unit whose evaluation ends without an action (a wait on its own tile,
 * modes.md § 0) stays available to the later phases, as in the original.
 */

/** sub_0805D344: the phase's units that have not acted, the most CO-adjusted movement first, slot order among equals (stable sort). */
function queue(t: Turn, phase: UnitPhase): Unit[] {
  const units = t.s.units.filter((u) => u.owner === t.me && !u.done && u.carriedBy === null && phase.take(t, u));
  const move = new Map(units.map((u) => [u.id, movePoints(t.s, t.rules, u)]));
  return units.sort((a, b) => move.get(b.id)! - move.get(a.id)!);
}

/**
 * The counters of the units that already acted this turn (soldiers' and mode
 * 3 property claims, escorts, ride and Lander requests): the original keeps them from its earlier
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
    if (cls === 'foot') reclaimSoldier(a);
    else if (cls === 'direct' || cls === 'indirect') {
      // A unit whose mode found no goal on a map with a port waits for a Lander (request 3, sub_0805F4F8).
      const ferried = waitsForLander(t, u.type);
      if (!ferried && a.mode !== 3 && !(cls === 'direct' && a.mode === 2)) continue;
      if (modeGoal(a, searchFlood(a), true) === FALLBACK && ferried) t.requests.set(u.id, LANDER_RIDE);
    }
  }
}

/** A soldier's claim and ride request: toward its goal (sub_0805BFDC), or those of step 6 without one (none when the level woke it). */
function reclaimSoldier(a: Actor): void {
  const plane = searchFlood(a);
  const goal = footGoal(a, plane, true);
  if (goal >= 0) {
    askRide(a, goal, plane);
    return;
  }
  if (wakeGoal(a, plane) !== FALLBACK) return;
  const request = noGoalRequest(a);
  if (request !== null) a.t.requests.set(a.u.id, request);
}

/** The first power check is behind us once any own unit has acted this turn. */
const firstPassed = (t: Turn) => t.s.units.some((u) => u.owner === t.me && u.done);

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
  const pass = powerIndex(playerAt(t.s, t.me).powerState);
  for (const phase of phasesOf(t)) {
    if ('power' in phase) {
      if (t.options.noPowers || (phase.power === 'first' && firstPassed(t))) continue;
      const power = tryUsePower(t, phase.power, phase.index, pass);
      if (power) return power;
    } else if ('clearEscorts' in phase) {
      t.claims.escort.clear();
    } else {
      for (const u of queue(t, phase)) {
        const action = evaluate(t, phase, u);
        if (action) return action;
      }
    }
  }
  return null;
}

/** The next action of the GBA computer player whose turn it is, under a level's options (levels.ts): a power, a unit's move, a purchase, and finally End turn. */
export function gbaNextAction(s: GameState, rules: Ruleset, game: GbaGame, options: LevelOptions = {}): Action {
  const t = newTurn(s, rules, game, options);
  reclaim(t);
  return runPhases(t) ?? gbaPurchase(t) ?? { type: 'endTurn' };
}
