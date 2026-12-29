import { pathTo, playerAt, powerIndex, tileIndex, unitById, type Action, type GameState, type Ruleset, type Unit } from '@awm/engine';
import { STAY, type Outcome } from '../ds/context.js';
import type { LevelOptions } from '../level-options.js';
import { fogSafe } from '../ds/turn.js';
import { gbaPurchase } from './build.js';
import { aiClass, newActor, newTurn, planMove, type Actor, type GbaGame, type Turn } from './context.js';
import { waitsForLander } from './fallback.js';
import { clearFoundRide, footGoal, noGoalRequest } from './foot.js';
import { recall, type Cursor } from './memo.js';
import { FALLBACK, modeGoal, searchFlood, wakeGoal } from './modes.js';
import { phasesOf, type UnitPhase } from './phases.js';
import { tryUsePower, type Check } from './power.js';
import { askRide, LANDER_RIDE } from './ride.js';
import { serviceStep } from './service.js';

/**
 * The GBA computer player's turn (sub_0806171C; AW1 0x080681AC), for AW1 and
 * AW2 maps (Normal, and Easy and Hard through their options): the phase
 * table, each phase running a queue of units through its handler, then the
 * purchases. Endless Wars asks for one action at a time. AW1 resumes where
 * its last decision stopped (memo.ts), so each queued unit is evaluated once,
 * as on the cartridge. AW2 keeps no memory: each call replays the table from
 * the start, skipping the units that have acted, and returns the first action
 * a unit decides, as ds/turn.ts does. Either way a unit whose evaluation ends
 * without an action (a wait on its own tile, modes.md § 0) stays available to
 * the later phases, as in the original.
 */

/** sub_0805D344 (AW1 0x0806417C): the phase's units that have not acted, the most movement (planMove) first, slot order among equals (stable sort); slot order alone in an unsorted phase. */
function queue(t: Turn, phase: UnitPhase): Unit[] {
  const units = t.s.units.filter((u) => u.owner === t.me && !u.done && u.carriedBy === null && phase.take(t, u));
  if (phase.unsorted) return units;
  const move = new Map(units.map((u) => [u.id, planMove(t, u)]));
  return units.sort((a, b) => move.get(b.id)! - move.get(a.id)!);
}

/**
 * AW2, and AW1 without a memory: the counters of the units that already acted this turn (soldiers' and mode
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
    clearFoundRide(a);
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

/** ShouldUsePowerAfterMoves (0x0806325C) puts AW1's step index back to 1, the soldiers' capture phase. */
const AW1_RESTART = 1;

/** Where the table is walked from after a power: Eagle's refreshed units start over, the counters and requests kept. */
function afterPower(t: Turn, check: Check, at: number): number {
  return t.game === 'aw1' && check === 'last' && playerAt(t.s, t.me).co?.id === 'eagle' ? AW1_RESTART : at + 1;
}

/**
 * The rest of a phase's queue after unit `ids[i]` acts. The original consumes
 * the entries it passes; a unit found done stays listed (it is passed over
 * again), so that a look-ahead which marks a unit done to try the next one
 * first (search.ts) does not drop it.
 */
function queueAfter(t: Turn, ids: number[], i: number): number[] {
  return [...ids.slice(0, i).filter((id) => unitById(t.s, id)?.done), ...ids.slice(i + 1)];
}

/**
 * The table's next action from `from` (AW1's memory: the position and the
 * units left of its queue), or null when every unit is done or staying; and
 * where the walk goes on after it.
 */
function runPhases(t: Turn, from: Cursor): { action: Action | null; next: Cursor } {
  const pass = powerIndex(playerAt(t.s, t.me).powerState);
  const phases = phasesOf(t);
  for (let at = from.at; at < phases.length; at++) {
    const phase = phases[at]!;
    if ('power' in phase) {
      if (t.options.noPowers || (phase.power === 'first' && firstPassed(t))) continue;
      const power = tryUsePower(t, phase.power, phase.index, pass);
      if (power) return { action: power, next: { at: afterPower(t, phase.power, at) } };
    } else if ('clearEscorts' in phase) {
      t.claims.escort.clear();
      t.claims.escortsCleared = true;
    } else {
      const ids = (at === from.at ? from.queue : undefined) ?? queue(t, phase).map((u) => u.id);
      for (let i = 0; i < ids.length; i++) {
        const u = unitById(t.s, ids[i]!);
        if (!u || u.done || u.carriedBy !== null) continue;
        const action = evaluate(t, phase, u);
        if (action) return { action, next: { at, queue: queueAfter(t, ids, i) } };
      }
    }
  }
  return { action: null, next: { at: phases.length } };
}

/** The next action of the GBA computer player whose turn it is, under a level's options (levels.ts): a power, a unit's move, a purchase, and finally End turn. */
export function gbaNextAction(s: GameState, rules: Ruleset, game: GbaGame, options: LevelOptions = {}): Action {
  const t = newTurn(s, rules, game, options);
  const memory = game === 'aw1' ? recall(t) : null;
  if (!memory?.resume) reclaim(t);
  const { action, next } = runPhases(t, memory?.resume ?? { at: 0 });
  const played: Action = action ?? gbaPurchase(t) ?? { type: 'endTurn' };
  return memory ? memory.remember(played, next) : played;
}
