import { pathTo, unitAt, walkPath, type Action, type GameState, type Ruleset, type Unit } from '@awm/engine';
import { newActor, newTurn, STAY, type Actor, type AiBehaviour, type DsOptions, type Plan, type Turn } from './context.js';
import { purchase } from './build.js';
import { captureSiteFor } from './capture.js';
import { CLEAR, FOG, kindOf, type PowerPhase, type UnitPhase } from './phases.js';
import { tryUsePower, wantsTagSwap } from './power.js';

/**
 * The Dual Strike computer player's turn (ai_turn_state.c, ai_turn_run.c,
 * ai_action_queue.c): a fixed table of phases, each running a queue of units
 * through their routine, then the purchases. Endless Wars asks for one
 * action at a time and keeps no memory, so each call replays the table from
 * the start, skipping the units that have acted, and returns the first
 * action a unit decides. Units that choose to stay are taken again by the
 * later phases, as in the original.
 *
 * The phase tables are in phases.ts.
 */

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
    if (site !== null) t.claims[site.idx]!++;
  }
}

/**
 * Whether a power check is already behind us: the first one once any unit
 * but an Oozium has acted, the middle one once a unit of the later phases
 * has (a direct unit, a transport, or a foot soldier that moved without
 * starting a capture).
 */
function checkPassed(t: Turn, when: PowerPhase['power']): boolean {
  if (when === 'last') return false;
  return t.s.units.some((u) => {
    if (u.owner !== t.me || !u.done) return false;
    const kind = kindOf(t.rules, u);
    if (when === 'first') return kind !== 'oozium';
    return kind === 'direct' || kind === 'transport' || kind === 'sea' || (kind === 'foot' && u.capture === 0);
  });
}

/**
 * What a move becomes when fog hides a unit in its way: one that walks into
 * a hidden enemy is stopped there by the engine, and cargo cannot land on a
 * hidden unit (the engine refuses the drop); either way the unit has found
 * the enemy and only waits.
 */
export function fogSafe(s: GameState, rules: Ruleset, a: Action): Action {
  if (a.type !== 'move' || a.then.type === 'wait') return a;
  const u = s.units.find((o) => o.id === a.unit);
  if (!u) return a;
  const blocked = walkPath(s, rules, u, a.path).trapped || (a.then.type === 'unload' && a.then.drops.some((d) => (unitAt(s, d.x, d.y)?.id ?? u.id) !== u.id));
  return blocked ? { ...a, then: { type: 'wait' } } : a;
}

function toAction(t: Turn, a: Actor, plan: Plan): Action {
  return fogSafe(t.s, t.rules, { type: 'move', unit: a.u.id, path: pathTo(t.s, a.moves.reach, plan.dest), then: plan.then });
}

/** The table's next action, or null when every unit is done or staying. */
function runPhases(t: Turn): Action | null {
  for (const phase of t.fog ? FOG : CLEAR) {
    if ('once' in phase) phase.once(t);
    else if ('power' in phase) {
      if (t.options.noPowers || checkPassed(t, phase.power)) continue;
      const power = tryUsePower(t, { index: phase.index, first: phase.power === 'first', last: phase.power === 'last' });
      if (power) return power;
    } else {
      for (const u of queue(t, phase)) {
        const a = newActor(t, u, phase.index);
        t.lastRoll = a.roll;
        const o = phase.act(a);
        if (o && o !== STAY) return toAction(t, a, o);
      }
    }
  }
  return null;
}

/**
 * The next action of the Dual Strike style computer player under a
 * behaviour (Player.aiBehaviour; General is the one Dual Strike gives the
 * computer's armies, the normal level) and a level's options (levels.ts).
 */
export function dsNextAction(s: GameState, rules: Ruleset, behaviour: AiBehaviour = 'general', options: DsOptions = {}): Action {
  const t = newTurn(s, rules, behaviour, options);
  reclaim(t);
  const action = runPhases(t) ?? purchase(t);
  if (action) return action;
  // AiTurn_RunPowerStep: after the front half of a tag power the partner takes over with every unit ready;
  // otherwise the pair may swap, which ends the turn.
  return s.players[s.current]!.tagHalf === 'front' || wantsTagSwap(t) ? { type: 'swap' } : { type: 'endTurn' };
}

/** The phase table's next action alone (no purchase, no end of turn), or null; the GBA port borrows it for transports until stage 4. */
export function dsUnitAction(s: GameState, rules: Ruleset, options: DsOptions = {}): Action | null {
  const t = newTurn(s, rules, 'general', options);
  reclaim(t);
  return runPhases(t);
}

/** The purchase step alone, or null; the GBA port borrows it until stage 4. */
export function dsPurchase(s: GameState, rules: Ruleset): Action | null {
  return purchase(newTurn(s, rules));
}
