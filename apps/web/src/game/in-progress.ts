import type { SavedGame } from '../settings.js';
import { Session, type GameSetup } from './session.js';

/** What the question asked before a new game names of the game in progress it would replace. */
export interface InProgressGame {
  name: string;
  day: number;
  /** A ranked game (community map or mission leaderboard): its attempt is lost with it. */
  ranked: boolean;
}

/**
 * The saved game behind Continue, as that question names it; null when there is none (a finished
 * game is not kept) or when it no longer replays (Continue could not open it either).
 * `missionRun` tells a mission game started with a leaderboard ticket.
 */
export function inProgressOf(saved: SavedGame | null, missionRun: (setup: GameSetup) => boolean): InProgressGame | null {
  if (!saved) return null;
  let day: number;
  try {
    day = Session.replay(saved.setup, saved.log).state.day;
  } catch {
    // A damaged save: there is nothing to lose that Continue could still open.
    return null;
  }
  return { name: saved.setup.map.name, day, ranked: saved.ranked !== undefined || missionRun(saved.setup) };
}
