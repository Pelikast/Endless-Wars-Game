/** The submenu of the original games' bugs: its switches per game, the list they keep, and where it shows. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bugFixesOf } from '@awm/engine';
import type { PublishedMap } from '@awm/online';
import { rulesFor } from '../src/game/session.js';
import { bugFixRows, draftFor, gameSetup, rememberedBugFixes, rowValue, setupRows, stepRow, toggleBugFix } from '../src/game/setup-draft.js';
import { LANGUAGES, setLanguage, t } from '../src/i18n/index.js';
import { DEMO_MAPS } from '../src/maps/index.js';
import { esc } from '../src/ui/dom.js';
import { rulesSheetHtml } from '../src/ui/game/rules-sheet.js';
import { closeBugMenu, loadBoard, mapPageSpec, stepOnMap, type MapPage } from '../src/ui/online/map-page.js';
import { bugFixesSpec, bugFixesValue, bugHelp, bugName } from '../src/ui/setup/bug-fixes.js';

const island = DEMO_MAPS.island;
const draft = draftFor('aw2:1', island, { base: 'aw2' });
const entry = { kind: 'fixBugs', player: 0 } as const;

afterEach(() => setLanguage('en'));

describe('the switches of the setup window', () => {
  it('are one per bug of the chosen game, all off', () => {
    for (const base of ['aw1', 'aw2', 'awds'] as const) {
      const rows = bugFixRows({ base });
      expect(rows.map((r) => r.kind === 'bugFix' && r.fix)).toEqual(bugFixesOf(base));
    }
    expect(bugFixRows({ base: 'aw1' })).toHaveLength(19);
    expect(bugFixRows(draft)).toHaveLength(3);
    expect(bugFixRows(draft).map((r) => rowValue(draft, r))).toEqual(['off', 'off', 'off']);
    // The line leading to them is part of the window; they are not.
    expect(setupRows(draft)).toContainEqual(entry);
    expect(setupRows(draft).some((r) => r.kind === 'bugFix')).toBe(false);
  });

  it('turn one bug over at a time, either way, and the line leading to them counts', () => {
    const [, second] = bugFixRows(draft);
    const one = stepRow(draft, second!, -1);
    expect(one.fixBugs).toEqual(['phantomCargo']);
    expect(rowValue(one, second!)).toBe('on');
    expect(rowValue(one, entry)).toBe('1');
    expect(bugFixesValue(one.fixBugs, 'aw2')).toBe('1 of 3');
    expect(stepRow(one, second!, 1).fixBugs).toEqual([]);
    expect(bugFixesValue([], 'aw2')).toBe(t('setup.bugsOriginal'));
    // The entry itself changes nothing: it only opens the submenu.
    expect(stepRow(one, entry, 1)).toBe(one);
  });

  it('keep the fixes of other games’ rules, which only count for them', () => {
    expect(toggleBugFix(['joinGuard'], 'scoreWrap')).toEqual(['joinGuard', 'scoreWrap']);
    expect(bugFixesValue(['joinGuard', 'scoreWrap'], 'aw2')).toBe('1 of 3');
    expect(gameSetup({ ...draft, fixBugs: ['joinGuard', 'scoreWrap'] }, 1).fixBugs).toEqual(['scoreWrap']);
    expect(rememberedBugFixes(['joinGuard', 'scoreWrap'], ['neutralCap'], 'aw2')).toEqual(['neutralCap', 'joinGuard']);
    expect(rememberedBugFixes(true, true, 'aw2')).toEqual(['scoreWrap', 'phantomCargo']);
    expect(rememberedBugFixes(undefined, undefined, 'aw1')).toEqual([]);
  });
});

describe('the words of the bugs', () => {
  it('exist for every bug in every language', () => {
    for (const lang of Object.keys(LANGUAGES) as (keyof typeof LANGUAGES)[]) {
      setLanguage(lang);
      for (const id of bugFixesOf('aw1')) {
        expect(bugName(id), `${lang} ${id}`).not.toContain('bugFix.');
        expect(bugHelp(id), `${lang} ${id}`).not.toContain('bugFix.');
      }
    }
  });

  it('name the fixes that are on in the rules of the game', () => {
    const { rules, exact } = rulesFor(island, 'aw2');
    const sheet = rulesSheetHtml('', rules, exact, { fixBugs: ['neutralCap'] });
    expect(sheet).toContain(esc(t('rules.bugsFixed', { list: bugName('neutralCap') })));
    expect(sheet).not.toContain(esc(bugName('scoreWrap')));
    // An earlier version's `true`: its own fixes under these rules.
    expect(rulesSheetHtml('', rules, exact, { fixBugs: true })).toContain(esc(`${bugName('scoreWrap')}, ${bugName('phantomCargo')}`));
    expect(rulesSheetHtml('', rules, exact, {})).not.toContain('gm-note');
  });

  it('are listed with their help in the submenu', () => {
    const spec = bugFixesSpec(['scoreWrap'], 'aw2');
    const switches = spec.lines.flatMap((l) => (l.kind === 'pick' ? [l] : []));
    expect(switches.map((l) => l.value)).toEqual([t('bugFix.fixed'), t('setup.bugsOriginal'), t('setup.bugsOriginal')]);
    expect(switches.map((l) => l.note)).toEqual(bugFixesOf('aw2').map(bugHelp));
    expect(spec.lines[0]).toMatchObject({ kind: 'text', html: expect.stringContaining(esc(t('bugFix.note'))) });
    expect(spec.buttons.map((b) => b.id)).toEqual(['done']);
  });
});

describe('the submenu on a map’s page', () => {
  const map = { id: 'm1', base: 'aw2', owner: null, map: island } as PublishedMap;
  const newPage = (): MapPage => ({ map, tab: 'board', level: 'normal', fixBugs: ['joinGuard'], co: null, rating: {}, board: [] });

  it('opens over the page, and the board is read again only when the variant changes', async () => {
    const service = { leaderboard: vi.fn(async () => []) };
    const p = newPage();
    await loadBoard(service, p);
    expect(service.leaderboard).toHaveBeenLastCalledWith('m1', 'normal', undefined, false);
    expect(stepOnMap(p, 'bugs', 1)).toBe(false);
    expect(mapPageSpec(p, null, '', '').title).toBe(t('bugFix.title'));
    expect(stepOnMap(p, 'fix-scoreWrap', 1)).toBe(false);
    // The AW1 fix wanted elsewhere is kept, and has no say here.
    expect(p.fixBugs).toEqual(['joinGuard', 'scoreWrap']);
    expect(closeBugMenu(p)).toBe(true);
    await loadBoard(service, p);
    expect(service.leaderboard).toHaveBeenLastCalledWith('m1', 'normal', undefined, true);
    stepOnMap(p, 'bugs', 1);
    stepOnMap(p, 'fix-neutralCap', 1);
    expect(closeBugMenu(p)).toBe(false);
    expect(mapPageSpec(p, null, '', '').lines[1]).toMatchObject({ id: 'bugs', value: '2 of 3' });
  });

  it('is not offered on a challenge of the day', async () => {
    const service = { leaderboard: vi.fn(async () => []) };
    const p = { ...newPage(), map: { ...map, dailyOn: '2026-12-26' }, fixBugs: ['scoreWrap' as const] };
    await loadBoard(service, p);
    expect(service.leaderboard).toHaveBeenLastCalledWith('m1', 'normal', undefined, false);
    expect(mapPageSpec(p, null, '', '').lines.some((l) => l.kind === 'pick' && l.id === 'bugs')).toBe(false);
  });
});
