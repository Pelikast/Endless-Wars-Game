import { describe, expect, it } from 'vitest';
import { historyStep, screenOfState, screenStack, SCREEN_PARENT } from '../src/ui/boot.js';

describe('screen machine', () => {
  it('goes deeper with a new history entry and back with the browser', () => {
    expect(historyStep('title', 'menu')).toBe('push');
    expect(historyStep('menu', 'game')).toBe('push');
    expect(historyStep('menu', 'online')).toBe('push');
    expect(historyStep('game', 'menu')).toBe('back');
    expect(historyStep('menu', 'title')).toBe('back');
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

  it('keeps the entries under a screen the page opens on', () => {
    expect(screenStack('title')).toEqual([]);
    expect(screenStack('menu')).toEqual(['title']);
    expect(screenStack('game')).toEqual(['title', 'menu']);
    expect(screenStack('import')).toEqual([]);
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

describe('title map', () => {
  const mission = (index: number, units: number, group = 'campaign', w = 20, hard = false) =>
    ({ id: `aw2:${index}`, game: 'aw2', group, index, name: '', hard, coChoice: [], map: { width: w, height: 12, units: Array(units).fill({}) } }) as never;
  it('takes the busiest of the first campaign maps that fill the screen', async () => {
    const { titleMap } = await import('../src/brand/title-map.js');
    const list = [mission(3, 9, 'versus'), mission(0, 4), mission(1, 7), mission(2, 30, 'campaign', 10), mission(4, 50, 'campaign', 20, true)];
    expect(titleMap(list, 'aw2')!.units.length).toBe(7);
    expect(titleMap(list, 'aw1')).toBe(null);
  });
});
