/** The submenu of the original games' bugs: its switches per game, the list they keep, and where it shows. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bugFixGroupsOf } from '@awm/engine';
import type { PublishedMap } from '@awm/online';
import { rulesFor } from '../src/game/session.js';
import { bugFixRows, draftFor, gameSetup, missionRows, rememberedBugFixes, rowValue, setupRows, stepRow } from '../src/game/setup-draft.js';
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
  it('are one per group of bugs of the chosen game, all off: five for AW1, three for AW2', () => {
    for (const base of ['aw1', 'aw2', 'awds'] as const) {
      const rows = bugFixRows({ base });
      expect(rows.map((r) => r.kind === 'bugFix' && r.group)).toEqual(bugFixGroupsOf(base));
    }
    expect(bugFixRows({ base: 'aw1' })).toHaveLength(5);
    expect(bugFixRows(draft)).toHaveLength(3);
    expect(bugFixRows(draft).map((r) => rowValue(draft, r))).toEqual(['off', 'off', 'off']);
    // The line leading to them is on the first page; they are not, and the custom page has neither.
    expect(missionRows(draft, [])).toContainEqual(entry);
    expect(missionRows(draft, []).some((r) => r.kind === 'bugFix')).toBe(false);
    expect(setupRows(draft).some((r) => r.kind === 'bugFix' || r.kind === 'fixBugs')).toBe(false);
  });

  it('turn a whole group over, either way, and the line leading to them counts groups', () => {
    const aw1 = draftFor('aw1:1', island, { base: 'aw1' });
    const army = bugFixRows(aw1)[4]!;
    const one = stepRow(aw1, army, -1);
    expect(one.fixBugs).toEqual(['joinGuard', 'neutralCap']);
    expect(rowValue(one, army)).toBe('on');
    expect(rowValue(one, entry)).toBe('1');
    expect(bugFixesValue(one.fixBugs, 'aw1')).toBe('1 of 5');
    expect(stepRow(one, army, 1).fixBugs).toEqual([]);
    expect(bugFixesValue([], 'aw2')).toBe(t('setup.bugsOriginal'));
    // The entry itself changes nothing: it only opens the submenu.
    expect(stepRow(one, entry, 1)).toBe(one);
  });

  it('show a choice saved before the groups as partly on, and turn its group on whole', () => {
    const old = { ...draftFor('aw1:1', island, { base: 'aw1' }), fixBugs: ['joinGuard' as const] };
    const army = bugFixRows(old)[4]!;
    expect(rowValue(old, army)).toBe('partial');
    expect(bugFixesValue(old.fixBugs, 'aw1')).toBe('1 of 5');
    expect(bugFixesSpec(old.fixBugs, 'aw1').lines).toContainEqual(expect.objectContaining({ id: 'fix-army', value: 'Partly' }));
    for (const dir of [1, -1] as const) expect(stepRow(old, army, dir).fixBugs).toEqual(['joinGuard', 'neutralCap']);
  });

  it('keep the fixes of other games’ rules, which only count for them', () => {
    const wanted = stepRow({ ...draft, fixBugs: ['joinGuard'] }, bugFixRows(draft)[0]!, 1).fixBugs;
    expect(wanted).toEqual(['scoreWrap', 'joinGuard']);
    expect(bugFixesValue(wanted, 'aw2')).toBe('1 of 3');
    expect(gameSetup({ ...draft, fixBugs: wanted }, 1).fixBugs).toEqual(['scoreWrap']);
    expect(rememberedBugFixes(['joinGuard', 'scoreWrap'], ['neutralCap'], 'aw2')).toEqual(['neutralCap', 'joinGuard']);
    expect(rememberedBugFixes(true, true, 'aw2')).toEqual(['scoreWrap', 'phantomCargo']);
    expect(rememberedBugFixes(undefined, undefined, 'aw1')).toEqual([]);
  });
});

describe('the words of the bugs', () => {
  it('exist for every group under each game’s rules, in every language', () => {
    for (const lang of Object.keys(LANGUAGES) as (keyof typeof LANGUAGES)[]) {
      setLanguage(lang);
      for (const base of ['aw1', 'aw2'] as const) {
        for (const group of bugFixGroupsOf(base)) {
          expect(bugName(group, base), `${lang} ${base} ${group}`).not.toContain('bugFix.');
          expect(bugHelp(group, base), `${lang} ${base} ${group}`).not.toContain('bugFix.');
        }
      }
    }
  });

  it('say of AW2 only what is true of it', () => {
    expect(bugName('army', 'aw2')).not.toBe(bugName('army', 'aw1'));
    for (const group of bugFixGroupsOf('aw2')) expect(bugHelp(group, 'aw2')).not.toBe(bugHelp(group, 'aw1'));
  });

  it('name the groups that are on in the rules of the game', () => {
    const { rules, exact } = rulesFor(island, 'aw2');
    const sheet = rulesSheetHtml('', rules, exact, { fixBugs: ['neutralCap'] });
    expect(sheet).toContain(esc(t('rules.bugsFixed', { list: bugName('army', 'aw2') })));
    expect(sheet).not.toContain(esc(bugName('attacks', 'aw2')));
    expect(rulesSheetHtml('', rules, exact, {})).not.toContain('gm-note');
  });

  it('say which groups an earlier version’s `true` fixed only partly', () => {
    const { rules, exact } = rulesFor(island, 'aw1');
    const list = ['Misjudged attacks (partly)', 'Ghost units (partly)', 'Transports and landings (partly)', 'Purchases and protection (partly)'].join(', ');
    expect(rulesSheetHtml('', rules, exact, { fixBugs: true })).toContain(esc(t('rules.bugsFixed', { list })));
  });

  it('are listed with their help in the submenu', () => {
    const spec = bugFixesSpec(['scoreWrap'], 'aw2');
    const switches = spec.lines.flatMap((l) => (l.kind === 'pick' ? [l] : []));
    expect(switches.map((l) => l.value)).toEqual([t('bugFix.fixed'), t('setup.bugsOriginal'), t('setup.bugsOriginal')]);
    expect(switches.map((l) => l.note)).toEqual(bugFixGroupsOf('aw2').map((group) => bugHelp(group, 'aw2')));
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
    expect(stepOnMap(p, 'fix-attacks', 1)).toBe(false);
    // The AW1 fix wanted elsewhere is kept, and has no say here.
    expect(p.fixBugs).toEqual(['scoreWrap', 'joinGuard']);
    expect(closeBugMenu(p)).toBe(true);
    await loadBoard(service, p);
    expect(service.leaderboard).toHaveBeenLastCalledWith('m1', 'normal', undefined, true);
    stepOnMap(p, 'bugs', 1);
    stepOnMap(p, 'fix-army', 1);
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
