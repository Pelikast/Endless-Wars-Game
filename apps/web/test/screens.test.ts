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
    for (const page of ['campaign', 'versus', 'maps', 'options', 'credits'] as const) {
      expect(historyStep('menu', page)).toBe('push');
      expect(historyStep(page, 'menu')).toBe('back');
    }
    // A game started from a page takes the page's entry: going back leads to the menu.
    expect(historyStep('versus', 'game')).toBe('replace');
    expect(historyStep('campaign', 'game')).toBe('replace');
    expect(historyStep('maps', 'editor')).toBe('replace');
  });

  it('lists the main menu entries, Continue only with a saved game', () => {
    expect(menuEntries(false)).toEqual(['campaign', 'versus', 'editor', 'online', 'options', 'credits']);
    expect(menuEntries(true)[0]).toBe('continue');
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
    expect(screenOfState(null)).toBe(null);
    expect(screenOfState('menu')).toBe(null);
    // Every screen leads back to the title or out of the game.
    for (const s of Object.keys(SCREEN_PARENT) as (keyof typeof SCREEN_PARENT)[]) {
      let n = 0;
      for (let p = SCREEN_PARENT[s]; p; p = SCREEN_PARENT[p]) n++;
      expect(n).toBeLessThan(3);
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

describe('title field', () => {
  it('is mostly plains, with two armies on ground they can stand on, one on each bank', async () => {
    const { titleField } = await import('../src/brand/title-field.js');
    for (const seed of [1, 7, 12345, 2 ** 30]) {
      const f = titleField(seed);
      expect(f.tiles.length).toBe(f.width * f.height);
      expect(f.width).toBeGreaterThanOrEqual(32);
      expect(f.height).toBeGreaterThanOrEqual(32);
      const plains = f.tiles.filter((t) => t.terrain === 'plain').length;
      expect(plains / f.tiles.length).toBeGreaterThan(0.6);
      expect(f.tiles.some((t) => t.terrain === 'sea')).toBe(false);
      for (const army of [0, 1]) expect(f.units.filter((u) => u.owner === army).length).toBeGreaterThanOrEqual(12);
      const cells = new Set<number>();
      for (const u of f.units) {
        const t = f.tiles[u.y * f.width + u.x]!.terrain;
        const foot = u.type === 'infantry' || u.type === 'mech';
        expect(['plain', 'road', 'wood', ...(foot ? ['mountain'] : [])], `${u.type} on ${t}`).toContain(t);
        cells.add(u.y * f.width + u.x);
        // Orange Star on the river's left bank, Blue Moon on its right.
        const river = f.tiles.findIndex((tile, i) => Math.floor(i / f.width) === u.y && (tile.terrain === 'river' || tile.terrain === 'bridge'));
        expect(u.owner === 0 ? u.x < river % f.width : u.x > river % f.width).toBe(true);
      }
      expect(cells.size).toBe(f.units.length);
    }
    expect(titleField(3)).toEqual(titleField(3));
  });
});
