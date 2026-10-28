import { historyStep, screenOfState, type Screen } from '../ui/boot.js';
import { wipe } from '../ui/wipe.js';

/**
 * The screen shown and the browser history: one level deeper adds an entry,
 * back to the parent goes back one, anything else replaces it (`historyStep`).
 * `depth` in each entry tells whether an entry of ours lies below.
 */
const nav: { screen: Screen | null; following: boolean; ownBack: number } = {
  screen: null,
  /** Set while the screen follows the browser (back / forward): the history is already there. */
  following: false,
  /** Our own `history.back()` calls, whose popstate is ignored. */
  ownBack: 0,
};

/** True while a screen opens because the browser moved in its history (see `followHistory`). */
export const followingHistory = () => nav.following;

/** Records that `next` is now on screen, moving the browser history along (`follow`: it already moved). */
export function enter(next: Screen, follow = nav.following): void {
  const step = follow ? 'none' : historyStep(nav.screen, next);
  const depth = ((history.state as { depth?: number } | null)?.depth ?? 0) | 0;
  if (step === 'push') history.pushState({ screen: next, depth: depth + 1 }, '');
  else if (step === 'back' && depth > 0) {
    nav.ownBack++;
    history.back();
  } else if (step !== 'none') history.replaceState({ screen: next, depth }, '');
  if (nav.screen && nav.screen !== next) wipe();
  nav.screen = next;
}

/**
 * Opens the screen of each history entry the browser goes back or forward to.
 * `open` opens it (the editor cannot be opened again: it opens the menu).
 */
export function followHistory(open: (screen: Screen) => void): void {
  addEventListener('popstate', (e: PopStateEvent) => {
    if (nav.ownBack > 0) {
      nav.ownBack--;
      return;
    }
    const next = screenOfState(e.state);
    if (!next || next === nav.screen) return;
    nav.following = true;
    try {
      open(next);
    } finally {
      nav.following = false;
    }
    // A screen that cannot be opened again (the editor's map): the menu, in that entry.
    if (next !== 'title' && next !== 'import' && nav.screen !== next) history.replaceState({ ...(e.state as object), screen: nav.screen }, '');
  });
}
