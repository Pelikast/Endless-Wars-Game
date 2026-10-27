import {
  ActionError,
  applyAction,
  createGame,
  GAME_RULES,
  resolveRuleset,
  visibleTiles,
  walkPath,
  unitById,
  type Action,
  type GameEvent,
  type GameId,
  type GameState,
  type MapDef,
  type Ruleset,
} from '@awm/engine';
import type { View } from './actions.js';

/** Everything needed to start (and replay) a game: the map, the player's choices and the seed. */
export interface GameSetup {
  mapId: string;
  map: MapDef;
  base: GameId;
  /** CO per player ("awds:sami"), null for none. */
  cos: (string | null)[];
  seed: number;
}

/** Rules a map plays with, once the player picked the base game. */
export function rulesFor(map: MapDef, base: GameId): { rules: Ruleset; exact: Ruleset } {
  const choice = { ...map.rules, base };
  const rules = resolveRuleset(choice, GAME_RULES);
  const exact = choice.custom ? resolveRuleset({ ...choice, custom: undefined }, GAME_RULES) : rules;
  return { rules, exact };
}

/**
 * One game in progress: engine state plus the action log (a game is its
 * setup and its actions, which is also what a replay or a saved game is).
 */
export class Session {
  readonly rules: Ruleset;
  /** The same rules without the map's custom changes, for "rules of this map". */
  readonly exactRules: Ruleset;
  state: GameState;
  readonly log: Action[] = [];

  constructor(readonly setup: GameSetup) {
    const map: MapDef = {
      ...setup.map,
      players: setup.map.players.map((p, i) => ({ ...p, co: setup.cos[i] ?? undefined })),
    };
    const { rules, exact } = rulesFor(map, setup.base);
    this.rules = rules;
    this.exactRules = exact;
    this.state = createGame(map, rules, setup.seed);
  }

  /** Rebuilds a game from its setup and action log. */
  static replay(setup: GameSetup, log: Action[]): Session {
    const s = new Session(setup);
    for (const a of log) s.apply(a);
    return s;
  }

  /** What the player whose turn it is knows of the board. */
  view(): View {
    const team = this.state.players[this.state.current]!.team;
    return { team, vis: visibleTiles(this.state, this.rules, team) };
  }

  /**
   * Plays an action. A move whose path runs into an enemy hidden in fog is
   * turned into a Wait, as in the games. The state is left untouched when
   * the engine refuses the action.
   */
  apply(a: Action): { events: GameEvent[]; action: Action; trapped: boolean } {
    let action = a;
    let trapped = false;
    if (a.type === 'move' && a.then.type !== 'wait') {
      const u = unitById(this.state, a.unit);
      if (u && walkPath(this.state, this.rules, u, a.path).trapped) {
        action = { ...a, then: { type: 'wait' } };
        trapped = true;
      }
    }
    const before = structuredClone(this.state);
    try {
      const events = applyAction(this.state, this.rules, action);
      this.log.push(action);
      return { events, action, trapped };
    } catch (e) {
      this.state = before;
      throw e instanceof ActionError ? e : new ActionError(String(e));
    }
  }
}
