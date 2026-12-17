import { deepLinkOf, type DeepLink } from '../ui/boot.js';
import { battlesShown } from './dev-matches.js';

/**
 * The battle link the page was opened with (`?join=` / `?match=`, docs/MATCHES.md § 8), kept until it
 * is answered: through the first visit's ROM import and the sign-in, the title leads to the Battles
 * screen with it instead of the menu. Only with `?dev=matches` (or remembered, `app/dev-matches.ts`) until version 0.2.0.
 */

let pending: DeepLink | null = battlesShown ? deepLinkOf(location.search) : null;

/** The link still to answer, if any. */
export function pendingLink(): DeepLink | null {
  return pending;
}

/** The link was answered (joined, opened or dismissed): it leaves the address too, so a reload does not answer it again. */
export function dropLink(): void {
  pending = null;
  const url = new URL(location.href);
  for (const k of ['join', 'game', 'match']) url.searchParams.delete(k);
  history.replaceState(history.state, '', url);
}

/** A battle to open that did not come with the page's address (a notification tapped while the game was open). */
export function followLink(link: DeepLink): void {
  pending = link;
}
