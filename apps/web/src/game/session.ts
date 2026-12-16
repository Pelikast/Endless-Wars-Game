import { ActionError, applyAction, canSeeUnit, unitById, visibleTiles, type Action, type GameEvent, type GameState, type Ruleset, type UnitTypeId } from '@awm/engine';
import { fogTrap, startGame, type GameSetup } from '@awm/online';
import type { AiLevel, View } from '@awm/ai';

export { rulesFor, type GameSetup } from '@awm/online';

/**
 * Why the last action cannot be taken back: `none`, no action of the player on screen in this
 * turn (nor during the computer's, nor once the game is over); `once`, it was taken back already
 * and the one before stays played; `revealed`, it showed an enemy unit hidden in fog, so taking it
 * back would be scouting; `satellite`, it hit the battle satellite or fired its laser, which reset the
 * laser's charge the client counts (`app/mission-clock.ts`).
 */
export type UndoBlock = 'none' | 'once' | 'revealed' | 'satellite';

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
  /** Log length when the turn on screen began: only its own actions can be taken back. */
  private turnBegan = 0;
  /** Log length the last undo went back to: undo goes one step back, never two. */
  private undoneAt = -1;
  /** The last action showed its player's team an enemy unit it did not see (a fog trap too). */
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
      // A person's action in fog: the enemies in sight before it, to tell whether it showed one.
      const seen = this.state.fog && !this.isAi() && action.type !== 'endTurn' ? this.enemiesInSight() : null;
      // In place: the screen and the tests keep a reference to the state.
      const type = action.type === 'move' ? unitById(this.state, action.unit)?.type : undefined;
      const events = applyAction(this.state, this.rules, action);
      this.log.push(action);
      if (type) this.orders.set(type, (this.orders.get(type) ?? 0) + 1);
      if (events.some((e) => e.type === 'turn')) this.turnBegan = this.log.length;
      this.revealed = trapped || (seen !== null && [...this.enemiesInSight(before.current)].some((id) => !seen.has(id)));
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

  /** Ids of the enemy units the team of `player` sees now. */
  private enemiesInSight(player = this.state.current): Set<number> {
    const s = this.state;
    const team = s.players[player]?.team ?? player;
    const vis = visibleTiles(s, this.rules, team);
    return new Set(s.units.filter((u) => s.players[u.owner]?.team !== team && canSeeUnit(s, vis, team, u)).map((u) => u.id));
  }
}
