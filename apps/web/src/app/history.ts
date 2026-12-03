import { historyStep, screenOfState, type Screen } from '../ui/boot.js';
import { wipe } from '../ui/wipe.js';

/**
 * The screen shown and the browser history: one level deeper adds an entry,
 * back to the parent goes back one, anything else replaces it (`historyStep`).
 * `depth` in each entry tells whether an entry of ours lies below.
 */
const nav: { screen: Screen | null; following: boolean; ownBack: number; depth: number } = {
  screen: null,
  /** Set while the screen follows the browser (back / forward): the history is already there. */
  following: false,
  /** Our own `history.back()` calls, whose popstate is ignored. */
  ownBack: 0,
  /** Depth of the entry of the screen on view: a popstate to a shallower entry is the browser's Back. */
  depth: 0,
};

const depthOf = (state: unknown) => ((state as { depth?: number } | null)?.depth ?? 0) | 0;

/** True while a screen opens because the browser moved in its history (see `followHistory`). */
export const followingHistory = () => nav.following;

/**
 * Records that `next` is now on screen, moving the browser history along (`follow`: it already
 * moved). A screen opened for an entry that asked for another one (the editor's opens the menu)
 * renames that entry, once the screen is really there: screens open after awaiting their scene.
 */
export function enter(next: Screen, follow = nav.following): void {
  const step = follow ? 'none' : historyStep(nav.screen, next);
  const depth = depthOf(history.state);
  nav.depth = depth;
  if (step === 'push') {
    history.pushState({ screen: next, depth: depth + 1 }, '');
    nav.depth = depth + 1;
  } else if (step === 'back' && depth > 0) {
    nav.ownBack++;
    nav.depth = depth - 1;
    history.back();
  } else if (step !== 'none' || screenOfState(history.state) !== next) history.replaceState({ screen: next, depth }, '');
  if (nav.screen && nav.screen !== next) wipe();
  nav.screen = next;
}

/** What following the browser's Back and Forward buttons needs from the screens. */
export interface HistoryFollower {
  /** Opens the screen of an entry the browser moved to (the editor cannot open again: it opens the menu). */
  open(screen: Screen): void;
  /**
   * The Back button on a screen with levels of its own (a window, a question, a deeper list):
   * goes up one of them as Escape does and returns true; false at the screen's first level.
   */
  stepBack(): boolean;
}

/**
 * Follows the browser's buttons with the same rule as the screen's ◀, Escape and B: Back goes
 * up one level. Inside a screen the entry just left is put back, so the next Back is still ours.
 */
export function followHistory(follower: HistoryFollower): void {
  addEventListener('popstate', (e: PopStateEvent) => {
    if (nav.ownBack > 0) {
      nav.ownBack--;
      return;
    }
    if (nav.screen && depthOf(e.state) < nav.depth && follower.stepBack()) {
      history.pushState({ screen: nav.screen, depth: nav.depth }, '');
      return;
    }
    nav.depth = depthOf(e.state);
    const next = screenOfState(e.state);
    if (!next || next === nav.screen) return;
    nav.following = true;
    try {
      follower.open(next);
    } finally {
      nav.following = false;
    }
  });
}
