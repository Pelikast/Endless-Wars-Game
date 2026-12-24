/**
 * New versions of the game. The service worker (vite.config.ts) installs a new
 * version as soon as the browser finds it and takes over the open pages at
 * once (`skipWaiting`, `clients.claim`); the page itself still runs the code
 * it was loaded with, so the player is told, on the main menu only, that a
 * reload brings the new version (a game in progress is never interrupted; its
 * device save brings it back after the reload anyway).
 */
import { newerThan, readReleases, type Release } from '../changelog/read.js';

/**
 * What came after the `running` version, asked of the server (the new worker answers with the new
 * build's file); none when the file cannot be read or holds nothing newer.
 */
export async function fetchChanges(running: string, lang: string, http: typeof fetch = fetch): Promise<Release[]> {
  try {
    const res = await http('./changelog.json', { cache: 'no-cache' });
    return res.ok ? newerThan(readReleases(await res.json(), lang), running) : [];
  } catch {
    // Offline without the file, or not JSON: the window says there is no list and still offers Reload.
    return [];
  }
}

/**
 * Whether this page has the service worker: the built game served over http(s); not the development
 * server nor the single-file build, which has none to register.
 */
export const workerAvailable = () =>
  import.meta.env.PROD && import.meta.env.MODE !== 'single' && typeof navigator !== 'undefined' && 'serviceWorker' in navigator && location.protocol !== 'file:';

/** What `watchUpdates` needs of `navigator.serviceWorker` (a fake in the tests). */
export interface WorkerContainer {
  readonly controller: object | null;
  addEventListener(type: 'controllerchange', listener: () => void): void;
}

/**
 * Calls `ready` each time a new worker takes over a page that already had one. The first
 * worker of a first visit also takes the page over (`clients.claim`): that is no update.
 */
export function watchUpdates(sw: WorkerContainer, ready: () => void): void {
  let controlled = !!sw.controller;
  sw.addEventListener('controllerchange', () => {
    if (controlled) ready();
    controlled = true;
  });
}

/**
 * Registers the service worker (`./sw.js`, written by the build) and watches for new versions;
 * the browser looks for one at each visit, and again whenever the game comes back into view
 * (a phone keeps the page open for days).
 */
export function startUpdates(ready: () => void): void {
  const sw = navigator.serviceWorker;
  watchUpdates(sw, ready);
  window.addEventListener('load', () => {
    sw.register('./sw.js')
      .then((reg) => {
        document.addEventListener('visibilitychange', () => {
          // Offline or the server away: the next visit looks again.
          if (document.visibilityState === 'visible') reg.update().catch(() => {});
        });
      })
      // No worker (private browsing, an old browser): the game works online all the same.
      .catch(() => {});
  });
}
