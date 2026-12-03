import { describe, expect, it } from 'vitest';
import { ENTRY_SCREEN, historyStep, menuEntries, screenOfState, SCREEN_PARENT } from '../src/ui/boot.js';

describe('screen machine', () => {
  it('goes deeper with a new history entry and back with the browser', () => {
    expect(historyStep('title', 'menu')).toBe('push');
    expect(historyStep('menu', 'game')).toBe('push');
    expect(historyStep('menu', 'online')).toBe('push');
    expect(historyStep('game', 'menu')).toBe('back');
    expect(historyStep('menu', 'title')).toBe('back');
    // The pages of the main menu, and back.
    for (const page of ['campaign', 'online', 'maps', 'options', 'credits'] as const) {
      expect(historyStep('menu', page)).toBe('push');
      expect(historyStep(page, 'menu')).toBe('back');
    }
    // A game started from a page takes the page's entry: going back leads to the menu.
    expect(historyStep('campaign', 'game')).toBe('replace');
    expect(historyStep('maps', 'editor')).toBe('replace');
  });

  it('lists the five main menu entries (no free battle), Continue only with a saved game', () => {
    expect(menuEntries(false)).toEqual(['campaign', 'online', 'editor', 'options', 'credits']);
    expect(menuEntries(true)).toEqual(['continue', ...menuEntries(false)]);
    for (const e of menuEntries(true)) expect(SCREEN_PARENT[ENTRY_SCREEN[e]]).toBe('menu');
  });

  it('replaces the entry between screens of the same level', () => {
    expect(historyStep('import', 'title')).toBe('replace');
    expect(historyStep('editor', 'game')).toBe('replace');
    expect(historyStep('game', 'editor')).toBe('replace');
    expect(historyStep('online', 'game')).toBe('replace');
    expect(historyStep(null, 'title')).toBe('replace');
    expect(historyStep('menu', 'menu')).toBe('none');
    // Removing the last ROM from the menu: back to the import screen.
    expect(historyStep('menu', 'import')).toBe('replace');
  });

  it('reads only our history entries', () => {
    expect(screenOfState({ screen: 'menu' })).toBe('menu');
    expect(screenOfState({ screen: 'nowhere' })).toBe(null);
    // The free battle screen of older versions, left in the history of an open tab.
    expect(screenOfState({ screen: 'versus' })).toBe(null);
    expect(screenOfState(null)).toBe(null);
    expect(screenOfState('menu')).toBe(null);
    // Every screen leads back to the title or out of the game (privacy is the deepest: credits, menu, title).
    for (const s of Object.keys(SCREEN_PARENT) as (keyof typeof SCREEN_PARENT)[]) {
      let n = 0;
      for (let p = SCREEN_PARENT[s]; p; p = SCREEN_PARENT[p]) n++;
      expect(n).toBeLessThan(4);
    }
  });
});

describe('options', () => {
  it('walks each value with left and right, wrapping', async () => {
    const { OPTION_ROWS, optionValue, stepOption } = await import('../src/ui/options-ui.js');
    const { loadSettings } = await import('../src/settings.js');
    const s = loadSettings();
    for (const row of OPTION_ROWS) {
      expect(row.values).toContain(optionValue(s, row));
      let x = s;
      for (let i = 0; i < row.values.length; i++) x = stepOption(x, row, 1);
      expect(optionValue(x, row), row.key).toBe(optionValue(s, row));
      expect(optionValue(stepOption(stepOption(s, row, -1), row, 1), row)).toBe(optionValue(s, row));
      if (row.values.length > 1) expect(optionValue(stepOption(s, row, 1), row)).not.toBe(optionValue(s, row));
    }
  });
});
