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
import type { AiLevel, View } from '@awm/ai';

/** Everything needed to start (and replay) a game: the map, the player's choices and the seed. */
export interface GameSetup {
  mapId: string;
  map: MapDef;
  base: GameId;
  /** CO per player ("awds:sami"), null for none. */
  cos: (string | null)[];
  /** Dual Strike tag partner per player (absent or null: none; absent list: the map's). */
  tagCos?: (string | null)[];
  /** Players the computer plays (absent: everyone is human). */
  ai?: boolean[];
  /** Difficulty of each computer player (default: normal). */
  aiLevel?: AiLevel[];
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
      players: setup.map.players.map((p, i) => ({
        ...p,
        co: setup.cos[i] ?? undefined,
        tagCo: setup.tagCos ? setup.tagCos[i] ?? undefined : p.tagCo,
        ai: setup.ai?.[i] ?? false,
      })),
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

  isAi(player = this.state.current): boolean {
    return this.state.players[player]!.ai;
  }

  aiLevel(player = this.state.current): AiLevel {
    return this.setup.aiLevel?.[player] ?? 'normal';
  }

  /** Human players still in the game. */
  humans(): number {
    return this.state.players.filter((p) => !p.ai && !p.defeated).length;
  }

  /**
   * Whose eyes the screen shows: the player whose turn it is, or during the
   * computer's turn the human who plays next (so fog hides what they can't see).
   */
  viewerTeam(): number {
    const s = this.state;
    const n = s.players.length;
    for (let k = 0; k < n; k++) {
      const p = s.players[(s.current + k) % n]!;
      if (!p.ai && !p.defeated) return p.team;
    }
    return s.players[s.current]!.team;
  }

  /** What the screen shows of the board (see viewerTeam). */
  view(): View {
    const team = this.viewerTeam();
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
