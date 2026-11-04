import { ActionError, applyAction, unitById, visibleTiles, type Action, type GameEvent, type GameState, type Ruleset, type UnitTypeId } from '@awm/engine';
import { fogTrap, startGame, type GameSetup } from '@awm/online';
import type { AiLevel, View } from '@awm/ai';

export { rulesFor, type GameSetup } from '@awm/online';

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
  /** Orders given so far, by anyone, by unit type (AW2's tutorial End scenes test them: `DialogueOrderTest`). */
  readonly orders = new Map<UnitTypeId, number>();

  constructor(readonly setup: GameSetup) {
    const { rules, exact, state } = startGame(setup);
    this.rules = rules;
    this.exactRules = exact;
    this.state = state;
  }

  /** Rebuilds a game from its setup and action log. */
  static replay(setup: GameSetup, log: Action[]): Session {
    const s = new Session(setup);
    for (const a of log) s.apply(a);
    return s;
  }

  isAi(player = this.state.current): boolean {
    return this.state.players[player]?.ai ?? false;
  }

  /** A computer player that only ends its turns (`GameSetup.passive`). */
  isPassive(player = this.state.current): boolean {
    return this.setup.passive?.[player] ?? false;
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
      const p = s.players[(s.current + k) % n];
      if (p && !p.ai && !p.defeated) return p.team;
    }
    return s.players[s.current]?.team ?? 0;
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
    const { action, trapped } = fogTrap(this.state, this.rules, a);
    const before = structuredClone(this.state);
    try {
      // In place: the screen and the tests keep a reference to the state.
      const type = action.type === 'move' ? unitById(this.state, action.unit)?.type : undefined;
      const events = applyAction(this.state, this.rules, action);
      this.log.push(action);
      if (type) this.orders.set(type, (this.orders.get(type) ?? 0) + 1);
      return { events, action, trapped };
    } catch (e) {
      this.state = before;
      throw e instanceof ActionError ? e : new ActionError(String(e));
    }
  }
}
