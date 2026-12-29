import {
  ActionError,
  applyAction,
  createGame,
  GAME_RULES,
  resolveRuleset,
  setBugFixes,
  unitById,
  walkPath,
  type Action,
  type BugFixes,
  type GameEvent,
  type GameId,
  type GameState,
  type MapDef,
  type Ruleset,
} from '@awm/engine';
import type { AiLevel } from '@awm/ai';

/**
 * Starting and playing a game the same way on the device and on the server
 * (which replays a submitted game to check its score): a game is its setup
 * and its list of actions.
 */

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
  /**
   * Obsolete, ignored: games set up before version 0.1.1 marked here the enemy army of AW1's first three
   * Field Training missions, which then only ended its turns. The computer now plays it like any other
   * enemy; the field stays so that those saved games still read (player data keeps its fields).
   */
  passive?: boolean[];
  seed: number;
  /** The computer player's revision (AI_REVISION of @awm/ai): a ranked game keeps the one it started with; absent: the latest. */
  aiRevision?: number;
  /** The original games' bugs the player asked to have fixed (`GameState.fixBugs`); absent: the original, bugs included. */
  fixBugs?: BugFixes;
  /** The mission's luck lock switched off (`GameState.luckLockOff`), in a free game only; absent or false: as the mission has it. */
  luckLockOff?: boolean;
  /**
   * The player changed the match rules of the map before playing (fog, weather, funds, limits, CO powers, as
   * the cartridges allow on a versus map; the changes are written in `map`): a free game, never ranked. Absent
   * otherwise.
   */
  customRules?: true;
  /**
   * `RULES_REVISION` of the client the game was started with, sent with its score so that the server tells a
   * game of older rules from a wrong one. Set when a game starts, never on resume; absent: a save from before
   * the revisions (sent as 0). The rules and the replay never read it.
   */
  rulesRevision?: number;
}

/** Rules a map plays with, once the player picked the base game. */
export function rulesFor(map: MapDef, base: GameId): { rules: Ruleset; exact: Ruleset } {
  const choice = { ...map.rules, base };
  const rules = resolveRuleset(choice, GAME_RULES);
  const exact = choice.custom ? resolveRuleset({ ...choice, custom: undefined }, GAME_RULES) : rules;
  return { rules, exact };
}

/** The map with the setup's COs, partners and computer players applied. */
function setupMap(setup: GameSetup): MapDef {
  return {
    ...setup.map,
    players: setup.map.players.map((p, i) => ({
      ...p,
      co: setup.cos[i] ?? undefined,
      tagCo: setup.tagCos ? setup.tagCos[i] ?? undefined : p.tagCo,
      ai: setup.ai?.[i] ?? false,
    })),
  };
}

/** Rules and starting state of a setup. */
export function startGame(setup: GameSetup): { rules: Ruleset; exact: Ruleset; state: GameState } {
  const map = setupMap(setup);
  const { rules, exact } = rulesFor(map, setup.base);
  const state = createGame(map, rules, setup.seed);
  if (setup.aiRevision !== undefined) state.aiRevision = setup.aiRevision;
  // Only when asked: the state of a game without these options stays as it always was.
  setBugFixes(state, setup.fixBugs, setup.base);
  if (setup.luckLockOff) state.luckLockOff = true;
  return { rules, exact, state };
}

/**
 * The action really played: a move whose path runs into an enemy becomes a
 * Wait, as in the games; the engine then refuses it if the army saw that enemy
 * (it stops only at one hidden in fog, or dived).
 */
export function fogTrap(s: GameState, rules: Ruleset, a: Action): { action: Action; trapped: boolean } {
  if (a.type === 'move' && a.then.type !== 'wait') {
    const u = unitById(s, a.unit);
    if (u && walkPath(s, rules, u, a.path).trapped) return { action: { ...a, then: { type: 'wait' } }, trapped: true };
  }
  return { action: a, trapped: false };
}

/** Whether something the army did not see stopped the action: the move on its way (`fogTrap`), or a drop at its end (the engine's rule). */
export const stoppedByFog = (events: readonly GameEvent[]): boolean => events.some((e) => e.type === 'moved' && e.trapped);

/**
 * Plays an action (after `fogTrap`) on a copy-safe basis: the state is left
 * untouched when the engine refuses it. Returns the new state.
 */
export function playAction(s: GameState, rules: Ruleset, a: Action): { state: GameState; events: GameEvent[]; action: Action; trapped: boolean } {
  const { action } = fogTrap(s, rules, a);
  const next = structuredClone(s);
  try {
    const events = applyAction(next, rules, action);
    return { state: next, events, action, trapped: stoppedByFog(events) };
  } catch (e) {
    throw e instanceof ActionError ? e : new ActionError(String(e));
  }
}
