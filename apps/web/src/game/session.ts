import { ActionError, applyAction, unitById, visibleTiles, type Action, type GameEvent, type GameState, type Ruleset, type UnitTypeId } from '@awm/engine';
import { fogTrap, revealedTo, startGame, type GameSetup } from '@awm/online';
import type { AiLevel, View } from '@awm/ai';

export { rulesFor, type GameSetup } from '@awm/online';

/**
 * Why the last action cannot be taken back: `none`, no action of the player on screen in this
 * turn (nor during the computer's, nor once the game is over); `once`, it was taken back already
 * and the one before stays played; `revealed`, it showed something fog hid (an enemy unit, a
 * property's owner or capture: `revealedTo`, as online battles refuse it), so taking it back would be scouting; `satellite`, it hit the battle satellite or fired its laser, which reset the
 * laser's charge the client counts (`app/mission-clock.ts`).
 */
export type UndoBlock = 'none' | 'once' | 'revealed' | 'satellite';

/**
 * What the screen and the turn's flow read of a game, whoever referees it: this device (`Session`)
 * or a battle's server (`MatchSession`, whose state is the seat's view).
 */
export interface GameSession {
  readonly setup: GameSetup;
  readonly rules: Ruleset;
  readonly exactRules: Ruleset;
  readonly state: GameState;
  /** The actions shown on this device, oldest first. */
  readonly log: readonly Action[];
  readonly orders: ReadonlyMap<UnitTypeId, number>;
  isAi(player?: number): boolean;
  aiLevel(player?: number): AiLevel;
  humans(): number;
  viewerTeam(): number;
  view(): View;
  undoBlock(): UndoBlock | null;
}

/**
 * One game in progress: engine state plus the action log (a game is its
 * setup and its actions, which is also what a replay or a saved game is).
 */
export class Session implements GameSession {
  readonly rules: Ruleset;
  /** The same rules without the map's custom changes, for "rules of this map". */
  readonly exactRules: Ruleset;
  state: GameState;
  readonly log: Action[] = [];
  /** Orders given so far, by anyone, by unit type (AW2's tutorial End scenes test them: `DialogueOrderTest`). */
  readonly orders = new Map<UnitTypeId, number>();
  /** Log length when the turn on screen began: only its own actions can be taken back. */
  private turnBegan = 0;
  /** Log length the last undo went back to: undo goes one step back, never two. */
  private undoneAt = -1;
  /** The last action showed its player's team what fog hid (`revealedTo`; a fog trap too). */
  private revealed = false;
  /** The last action reached the battle satellite or fired its laser: the client's laser charge cannot go back with it. */
  private satellite = false;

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
      // A person's action in fog may show what fog hid.
      const watched = this.state.fog && !this.isAi() && action.type !== 'endTurn';
      // In place: the screen and the tests keep a reference to the state.
      const type = action.type === 'move' ? unitById(this.state, action.unit)?.type : undefined;
      const events = applyAction(this.state, this.rules, action);
      this.log.push(action);
      if (type) this.orders.set(type, (this.orders.get(type) ?? 0) + 1);
      if (events.some((e) => e.type === 'turn')) this.turnBegan = this.log.length;
      this.revealed = trapped || (watched && revealedTo(before, this.state, this.rules, before.current));
      this.satellite = events.some((e) => e.type === 'satellite' || e.type === 'laser');
      return { events, action, trapped };
    } catch (e) {
      this.state = before;
      throw e instanceof ActionError ? e : new ActionError(String(e));
    }
  }

  /** Why the last action cannot be taken back (`UndoBlock`), or null when it can. */
  undoBlock(): UndoBlock | null {
    if (this.state.winnerTeam !== null || this.isAi() || this.log.length <= this.turnBegan) return 'none';
    if (this.log.length === this.undoneAt) return 'once';
    return this.revealed ? 'revealed' : this.satellite ? 'satellite' : null;
  }

  /**
   * Takes back the last action: the game is played again from its setup without it, so it is
   * exactly the game as it was (the random stream too: the same attack again rolls the same luck).
   */
  undo(): Action {
    const last = this.log.at(-1);
    if (!last || this.undoBlock()) throw new ActionError('nothing to undo');
    const back = Session.replay(this.setup, this.log.slice(0, -1));
    this.state = back.state;
    this.log.pop();
    this.orders.clear();
    for (const [type, n] of back.orders) this.orders.set(type, n);
    this.turnBegan = back.turnBegan;
    this.revealed = back.revealed;
    this.satellite = back.satellite;
    this.undoneAt = this.log.length;
    return last;
  }
}
