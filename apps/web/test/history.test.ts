import { describe, expect, it, vi } from 'vitest';
import type { Screen } from '../src/ui/boot.js';

/** A browser history with entries and popstate (node has none). */
function fakeHistory() {
  const entries: unknown[] = [null];
  let at = 0;
  let onPop: ((e: { state: unknown }) => void) | null = null;
  const history = {
    get state() {
      return entries[at];
    },
    pushState: (s: unknown) => {
      entries.splice(at + 1, entries.length, s);
      at++;
    },
    replaceState: (s: unknown) => void (entries[at] = s),
    // The browser answers back() with a popstate later.
    back: () => {
      at--;
      queueMicrotask(() => onPop?.({ state: entries[at] }));
    },
  };
  vi.stubGlobal('history', history);
  vi.stubGlobal('addEventListener', (type: string, f: (e: { state: unknown }) => void) => type === 'popstate' && (onPop = f));
  return {
    entries: () => entries.slice(0, at + 1),
    /** The browser's own Back button. */
    pressBack: () => {
      at--;
      onPop?.({ state: entries[at] });
    },
  };
}

describe('browser history', () => {
  it('pushes deeper screens, goes back to parents and follows the Back button', async () => {
    const browser = fakeHistory();
    const { enter, followHistory, followingHistory } = await import('../src/app/history.js');
    const opened: Screen[] = [];
    followHistory((s) => {
      expect(followingHistory()).toBe(true);
      opened.push(s);
      enter(s);
    });
    enter('title');
    enter('menu');
    enter('campaign');
    enter('game');
    expect(browser.entries()).toEqual([
      { screen: 'title', depth: 0 },
      { screen: 'menu', depth: 1 },
      { screen: 'game', depth: 2 },
    ]);
    // Leaving the game for the menu goes back one entry; its popstate is ours and ignored.
    enter('menu');
    await Promise.resolve();
    expect(opened).toEqual([]);
    expect(browser.entries()).toEqual([
      { screen: 'title', depth: 0 },
      { screen: 'menu', depth: 1 },
    ]);
    // The browser's Back button opens the title.
    browser.pressBack();
    expect(opened).toEqual(['title']);
    expect(followingHistory()).toBe(false);
    vi.unstubAllGlobals();
  });
});
