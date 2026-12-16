import { canSeeUnit, playerAt, visibleTiles, type Action, type GameEvent, type GameState, type MapDef, type Ruleset } from '@awm/engine';
import { nextAiAction, type AiLevel } from '@awm/ai';
import island from '../../../apps/web/src/maps/island.json';
import river from '../../../apps/web/src/maps/river.json';
import houseRules from '../../../apps/web/src/maps/houseRules.json';
import { playAction, startGame } from '../src/index.js';

/** Games for the battle tests: the computer plays every army of the demo maps, fog forced on. */

export const DEMO_MAPS: Record<string, MapDef> = { island: island as MapDef, river: river as MapDef, houseRules: houseRules as MapDef };

/** One action of a game: the states around it, who played it and what happened. */
export interface Transition {
  before: GameState;
  after: GameState;
  actor: number;
  action: Action;
  events: GameEvent[];
}

export interface PlayedGame {
  name: string;
  rules: Ruleset;
  start: GameState;
  transitions: Transition[];
}

/** A computer-against-computer game on `map` with fog, up to `actions` actions. */
export function fogGame(name: string, map: MapDef, seed: number, actions: number, level: AiLevel = 'normal', base = map.rules.base): PlayedGame {
  const { rules, state: start } = startGame({ mapId: name, map: { ...map, fog: true }, base, cos: map.players.map((p) => p.co ?? null), seed });
  const transitions: Transition[] = [];
  let state = start;
  for (let n = 0; n < actions && state.winnerTeam === null; n++) {
    const actor = state.current;
    const r = playAction(state, rules, nextAiAction(state, rules, level));
    transitions.push({ before: state, after: r.state, actor, action: r.action, events: r.events });
    state = r.state;
  }
  return { name, rules, start, transitions };
}

/** The demo maps' fog games, each with its own seed, and one on AW2 rules (owners of unseen properties withheld). */
export function demoGames(actions: number): PlayedGame[] {
  return [
    fogGame('island', DEMO_MAPS.island!, 3, actions),
    fogGame('river', DEMO_MAPS.river!, 7, actions),
    fogGame('houseRules', DEMO_MAPS.houseRules!, 11, actions),
    fogGame('island-aw2', DEMO_MAPS.island!, 5, actions, 'normal', 'aw2'),
  ];
}

/** Units of other teams that `seat`'s team cannot see in `s` (carried ones included). */
export function hiddenFrom(s: GameState, rules: Ruleset, seat: number) {
  const team = playerAt(s, seat).team;
  const vis = visibleTiles(s, rules, team);
  return { vis, team, hidden: s.units.filter((u) => !canSeeUnit(s, vis, team, u)) };
}
