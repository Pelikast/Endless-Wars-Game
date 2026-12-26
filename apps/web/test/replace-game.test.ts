import { describe, expect, it, vi } from 'vitest';
import type { PublishedMap } from '@awm/online';
import { setLanguage, t } from '../src/i18n/index.js';
import { pressOnMap, type MapPage, type MapPageActions } from '../src/ui/online/map-page.js';
import { replaceAsk } from '../src/ui/setup/sheet.js';

// The console's pixel images are drawn on a canvas, which Node has not.
vi.mock('../src/ui/console.js', () => ({ consoleStyle: () => '' }));
setLanguage('en');

describe('starting a game from a community map’s page', () => {
  it('goes through the question about the game in progress, ranked or free', () => {
    const page = { map: { id: 'm' } as PublishedMap, level: 'normal', co: null, fixBugs: [], tab: 'map', rating: {}, board: null } satisfies MapPage;
    const asked: (() => void)[] = [];
    const playRanked = vi.fn(async () => {});
    const playFree = vi.fn();
    const actions: MapPageActions = {
      service: { rate: vi.fn(), report: vi.fn(), unpublish: vi.fn() },
      playRanked,
      playFree,
      start: (_m, go) => void asked.push(go),
      run: (f) => f(),
      edit: vi.fn(),
      signIn: vi.fn(),
      confirm: vi.fn(),
      say: vi.fn(),
      reload: vi.fn(),
      unpublished: vi.fn(),
    };
    pressOnMap('ranked', page, actions);
    pressOnMap('free', page, actions);
    // Nothing starts before the answer.
    expect(playRanked).not.toHaveBeenCalled();
    expect(playFree).not.toHaveBeenCalled();
    for (const go of asked) go();
    expect(playRanked).toHaveBeenCalledOnce();
    expect(playFree).toHaveBeenCalledOnce();
  });

  it('asks with the cursor on No', () => {
    const q = replaceAsk('Isle', { name: 'Isle', day: 3, ranked: false });
    expect(q.choices.map((c) => c.id)).toEqual(['no', 'yes']);
    expect(q.text).toBe(t('replaceGame.question', { name: 'Isle', day: 3 }));
  });
});
