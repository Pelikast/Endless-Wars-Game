import { fail } from './errors.js';
import type { GameEvent } from './game.js';
import type { PlayerIndex } from './ids.js';
import { guardsFallen, objectiveMet } from './objectives.js';
import { sameTeam } from './query.js';
import type { Ruleset } from './rules.js';
import { isProperty, playerAt, unitAt, type GameState } from './state.js';
import { dropCapture, removeUnit } from './units.js';

/** How players lose and games end: rout, HQ capture, mission objectives, capture and day limits. */

/**
 * Rout: no unit left after having had one (DS Player_HasUnitsLeft, AW2 sub_080271CC, both on by default:
 * DS Map_SetDefaultRules, AW2 sub_08034780). Structures do not keep an army in; an army that has not had
 * a unit yet is still in (AW2 Andy's Time: Black Hole starts with the Black Cannon only). A unit only
 * leaves the map destroyed (counted), joined into another or exploded, so an army without units has had
 * one when it lost or built one. A map may switch the rout off for every army (`MapDef.noRout`).
 */
export function routed(s: GameState, owner: PlayerIndex): boolean {
  if (s.noRout) return false;
  if (s.units.some((x) => x.owner === owner)) return false;
  return (s.stats.unitsLost[owner] ?? 0) > 0 || (s.stats.unitsBuilt[owner] ?? 0) > 0;
}

/**
 * Takes a player out: their units go, their buildings change hands, and the
 * game ends when one team (or none) is left. `captured`: the HQ or last lab
 * was taken by `by`.
 */
export function defeat(s: GameState, rules: Ruleset, loser: PlayerIndex, by: PlayerIndex | null, events: GameEvent[], captured = false): void {
  const p = playerAt(s, loser);
  if (p.defeated) return;
  p.defeated = true;
  events.push({ type: 'defeated', player: loser });
  for (const u of s.units.filter((x) => x.owner === loser)) removeUnit(s, rules, u, events, false);
  // DS LinkPlayerDefeatTask_TransferProperties: the buildings go to whoever
  // captured the HQ (or the last lab), else back to neutral, HQs as cities;
  // that team's captures of them stop.
  const heir = captured ? by : null;
  s.tiles.forEach((t, i) => {
    if (t.owner !== loser) return;
    t.owner = heir;
    if (t.terrain === 'hq') t.terrain = 'city';
    if (heir === null) return;
    const capturer = unitAt(s, i % s.width, Math.floor(i / s.width));
    if (capturer && sameTeam(s, capturer.owner, heir)) dropCapture(s, rules, capturer);
  });
  const teams = new Set(s.players.filter((x) => !x.defeated).map((x) => x.team));
  if (teams.size <= 1) {
    const [last] = teams;
    finish(s, last ?? null, events);
  }
}

export function finish(s: GameState, winner: number | null, events: GameEvent[]): void {
  s.winnerTeam = winner;
  events.push({ type: 'gameOver', winnerTeam: winner });
}

/** Hold-out objectives (`day`) are met when the named turn starts: checked at the start of `current`'s turn. */
export function runHoldOut(s: GameState, current: PlayerIndex, events: GameEvent[]): void {
  s.objectives.forEach((o, i) => {
    if (s.winnerTeam === null && o.type === 'day' && s.day >= o.day && (o.turn ?? o.player) === current && !playerAt(s, o.player).defeated) {
      events.push({ type: 'objective', index: i, player: o.player, met: true });
      finish(s, playerAt(s, o.player).team, events);
    }
  });
}

/**
 * The clock of a real-time limit ran out (action `timeUp`): the first `timeLimit` objective that
 * counts the current player's team makes its player's team win. Refused on any other turn: the
 * server replays the action as sent (it cannot prove the time), so only the team the clock counts
 * may give its own game away, as `resign` does. A limit cleared (`timeLimitCleared`) no longer counts.
 */
export function timeUp(s: GameState, events: GameEvent[]): void {
  if (s.timeLimitCleared) fail('the time limit was cleared');
  const i = s.objectives.findIndex((o) => o.type === 'timeLimit' && sameTeam(s, o.timed, s.current) && !playerAt(s, o.player).defeated);
  const o = s.objectives[i];
  if (!o) fail('no time limit on this turn');
  events.push({ type: 'objective', index: i, player: o.player, met: true });
  finish(s, playerAt(s, o.player).team, events);
}

/** After every action: mission objectives, then the capture limit, then the day limit (most properties wins). */
export function runLimits(s: GameState, rules: Ruleset, events: GameEvent[]): void {
  if (s.winnerTeam !== null) return;
  runObjectives(s, rules, events);
  if (s.winnerTeam !== null) return;
  const count = (team: number) =>
    s.tiles.filter((t) => t.owner !== null && isProperty(t.terrain) && playerAt(s, t.owner).team === team).length;
  const teams = [...new Set(s.players.filter((p) => !p.defeated).map((p) => p.team))];
  const { captureLimit, dayLimit } = s;
  if (captureLimit !== null) {
    const winner = teams.find((t) => count(t) >= captureLimit);
    if (winner !== undefined) finish(s, winner, events);
  }
  if (s.winnerTeam === null && dayLimit !== null && s.day > dayLimit) {
    const [first, second] = teams.map((t) => ({ t, n: count(t) })).sort((a, b) => b.n - a.n);
    finish(s, first && second && first.n === second.n ? null : first?.t ?? null, events);
  }
}

function runObjectives(s: GameState, rules: Ruleset, events: GameEvent[]): void {
  s.objectives.forEach((o, i) => {
    if (s.winnerTeam !== null || playerAt(s, o.player).defeated) return;
    if (o.type === 'protectUnit' || o.type === 'protectGroup') {
      if (guardsFallen(s, i)) {
        events.push({ type: 'objective', index: i, player: o.player, met: false });
        defeat(s, rules, o.player, null, events);
      }
    } else if (objectiveMet(s, o)) {
      events.push({ type: 'objective', index: i, player: o.player, met: true });
      finish(s, playerAt(s, o.player).team, events);
    }
  });
}
