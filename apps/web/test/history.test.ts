import { beforeEach, describe, expect, it, vi } from 'vitest';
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
    current: () => entries[at],
    /** The browser's own Back button. */
    pressBack: () => {
      at--;
      onPop?.({ state: entries[at] });
    },
  };
}

/** Lets the screens opened after an await (their scene) and the browser's own popstates through. */
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

type HistoryModule = typeof import('../src/app/history.js');

/**
 * The app's screens as `app/screens.ts` opens them: after awaiting their scene, with the
 * following flag read before. `levels` are the levels inside the screen on view (a window,
 * the missions of a series) that Back and the on-screen ◀ go up first.
 */
function screens(h: HistoryModule) {
  const opened: Screen[] = [];
  let levels = 0;
  const show = (s: Screen, inner = 0) => {
    const follow = h.followingHistory();
    void Promise.resolve().then(() => {
      h.enter(s, follow);
      levels = inner;
      opened.push(s);
    });
  };
  h.followHistory({
    open: (s) => show(s),
    stepBack: () => (levels > 0 ? (levels--, true) : false),
  });
  return {
    opened,
    show,
    levels: () => levels,
    deeper: () => void levels++,
    /** The on-screen ◀ (Escape, B): one level up, else the parent screen. */
    back: (parent: Screen) => (levels > 0 ? void levels-- : show(parent)),
  };
}

describe('browser history', () => {
  beforeEach(() => {
    vi.resetModules();
    return () => vi.unstubAllGlobals();
  });

  it('pushes deeper screens, goes back to parents and follows the Back button', async () => {
    const browser = fakeHistory();
    const { enter, followHistory, followingHistory } = await import('../src/app/history.js');
    const opened: Screen[] = [];
    followHistory({
      open: (s) => {
        expect(followingHistory()).toBe(true);
        opened.push(s);
        enter(s);
      },
      stepBack: () => false,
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
    await settle();
    expect(opened).toEqual([]);
    expect(browser.entries()).toEqual([
      { screen: 'title', depth: 0 },
      { screen: 'menu', depth: 1 },
    ]);
    // The browser's Back button opens the title.
    browser.pressBack();
    expect(opened).toEqual(['title']);
    expect(followingHistory()).toBe(false);
  });

  it('keeps the menu entry named menu after the Back button from a page (B1)', async () => {
    const browser = fakeHistory();
    const app = screens(await import('../src/app/history.js'));
    for (const s of ['title', 'menu', 'options'] as const) {
      app.show(s);
      await settle();
    }
    browser.pressBack();
    await settle();
    expect(browser.current()).toEqual({ screen: 'menu', depth: 1 });
    // Through the campaigns and back on screen, then another page: Back is the menu, never the title.
    app.show('campaign');
    await settle();
    app.back('menu');
    await settle();
    app.show('online');
    await settle();
    browser.pressBack();
    await settle();
    expect(app.opened.at(-1)).toBe('menu');
    expect(browser.entries()).toEqual([
      { screen: 'title', depth: 0 },
      { screen: 'menu', depth: 1 },
    ]);
  });

  it('goes up one level at a time inside a screen, as the on-screen back button does', async () => {
    const browser = fakeHistory();
    const app = screens(await import('../src/app/history.js'));
    for (const s of ['title', 'menu', 'campaign'] as const) {
      app.show(s);
      await settle();
    }
    // Campaign: a series opened, then a mission's setup window.
    app.deeper();
    app.deeper();
    browser.pressBack();
    await settle();
    expect(app.levels()).toBe(1);
    expect(app.opened.at(-1)).toBe('campaign');
    expect(browser.current()).toEqual({ screen: 'campaign', depth: 2 });
    browser.pressBack();
    await settle();
    expect(app.levels()).toBe(0);
    expect(browser.current()).toEqual({ screen: 'campaign', depth: 2 });
    browser.pressBack();
    await settle();
    expect(app.opened.at(-1)).toBe('menu');
    expect(browser.entries()).toEqual([
      { screen: 'title', depth: 0 },
      { screen: 'menu', depth: 1 },
    ]);
    // The on-screen button leaves a screen through the same entries.
    app.show('campaign');
    await settle();
    app.deeper();
    app.back('menu');
    app.back('menu');
    await settle();
    expect(app.opened.at(-1)).toBe('menu');
    expect(browser.entries()).toEqual([
      { screen: 'title', depth: 0 },
      { screen: 'menu', depth: 1 },
    ]);
  });

  it('names the entry after the screen that really opened (the editor cannot open again)', async () => {
    const browser = fakeHistory();
    const h = await import('../src/app/history.js');
    h.followHistory({ open: () => h.enter('menu'), stepBack: () => false });
    h.enter('title');
    h.enter('menu');
    h.enter('editor');
    // A page over the editor's entry (as after Forward): Back to the editor's entry opens the menu, and the entry says so.
    history.pushState({ screen: 'credits', depth: 3 }, '');
    h.enter('credits', true);
    browser.pressBack();
    expect(browser.current()).toEqual({ screen: 'menu', depth: 2 });
  });

  it('gives the import screen’s help page an entry, so Back closes it instead of leaving the site (R2)', async () => {
    const browser = fakeHistory();
    const app = screens(await import('../src/app/history.js'));
    app.show('import');
    await settle();
    app.show('howto');
    await settle();
    expect(browser.entries()).toEqual([
      { screen: 'import', depth: 0 },
      { screen: 'howto', depth: 1 },
    ]);
    browser.pressBack();
    await settle();
    expect(app.opened.at(-1)).toBe('import');
    expect(browser.entries()).toEqual([{ screen: 'import', depth: 0 }]);
  });

  it('puts Privacy one level below the Account tab of Options as below the Credits (R4)', async () => {
    const browser = fakeHistory();
    const app = screens(await import('../src/app/history.js'));
    for (const s of ['title', 'menu', 'options', 'privacy'] as const) {
      app.show(s);
      await settle();
    }
    browser.pressBack();
    await settle();
    expect(app.opened.at(-1)).toBe('options');
    expect(browser.current()).toEqual({ screen: 'options', depth: 2 });
    // The page’s own ◀ goes back through the same entry.
    app.show('privacy');
    await settle();
    app.back('options');
    await settle();
    expect(browser.entries()).toHaveLength(3);
    expect(browser.current()).toEqual({ screen: 'options', depth: 2 });
  });
});
