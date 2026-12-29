/** The challenge of the day's pure parts: its dates, what the screen lists and shows, the menu that opens it. */
import { LocalService } from '@awm/online';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { inProgressOf } from '../src/game/in-progress.js';
import { setLanguage } from '../src/i18n/index.js';
import islandJson from '../src/maps/island.json';
import { startMapRun } from '../src/online/map-runs.js';
import { readSavedGame } from '../src/saves/progress.js';
import { historyStep, menuEntries, SCREEN_PARENT } from '../src/ui/boot.js';
import { formatDay, timeLeft } from '../src/ui/daily/date.js';
import { challengeSpec } from '../src/ui/daily/page.js';
import { challengePreviewHtml, DAILY_PAGE, dailyEntries, dailyRow, missingText, sideNamesHtml, todayOf, type DailyList } from '../src/ui/daily/view.js';
import { matchupSides } from '../src/ui/matchup.js';
import { menuLayout } from '../src/ui/main-menu.js';
import { loadMapPage, type MapPage } from '../src/ui/online/map-page.js';
import { replaceQuestion } from '../src/ui/setup/sheet.js';
import type { MapDef } from '@awm/engine';

// The minimap is drawn on a canvas, which Node has none of.
vi.mock('../src/render/thumbnail.js', () => ({ minimapHtml: () => '<img class="ew-minimap">' }));

const island = islandJson as unknown as MapDef;
/** The demo map as a challenge: one person against one computer, both COs fixed. */
const challenge: MapDef = { ...island, name: 'seed-123', players: island.players.slice(0, 2).map((p, i) => ({ ...p, co: i ? 'aw2:max' : 'aw2:andy', ai: i === 1 })) };
const NOW = new Date('2026-12-27T10:00:00Z');

async function service(days: string[]) {
  const s = new LocalService(undefined, { now: () => NOW });
  for (const day of days) s.putChallenge(day, challenge);
  return s;
}

/** The day as this machine's English writes it. */
const ownDay = formatDay('2026-12-27', 'en', navigator.languages);

afterAll(() => setLanguage('en'));

describe('challenge dates', () => {
  it('writes a day the short way of each language, two digits each', () => {
    const day = '2026-12-07';
    expect(formatDay(day, 'fr')).toBe('07/12/26');
    expect(formatDay(day, 'de')).toBe('07.12.26');
    for (const lang of ['es', 'it', 'pt'] as const) expect(formatDay(day, lang)).toBe('07/12/26');
    expect(formatDay(day, 'en')).toBe('07/12/26');
    expect(formatDay(day, 'en', ['fr-FR', 'en-US'])).toBe('12/07/26');
    expect(formatDay(day, 'en', ['en', 'en-GB'])).toBe('07/12/26');
  });

  it('counts the started minute of the wait', () => {
    expect(timeLeft(NOW, new Date('2026-12-28T03:00:00Z'))).toEqual({ h: 17, m: 0 });
    expect(timeLeft(NOW, new Date(NOW.getTime() + 61_000))).toEqual({ h: 0, m: 2 });
    expect(timeLeft(NOW, NOW)).toEqual({ h: 0, m: 0 });
  });
});

describe('the screen', () => {
  it('is an entry of the main menu, first after Continue, and goes back to it', () => {
    expect(menuEntries(false)[0]).toBe('daily');
    expect(menuEntries(true).slice(0, 2)).toEqual(['continue', 'daily']);
    expect(SCREEN_PARENT.daily).toBe('menu');
    expect(historyStep('menu', 'daily')).toBe('push');
    expect(historyStep('daily', 'menu')).toBe('back');
  });

  it('lists today apart from the previous ones, with a way to older pages', async () => {
    const s = await service(['2026-12-25', '2026-12-27', '2026-12-26']);
    const data: DailyList = { list: await s.challenges(), more: false, day: '2026-12-27' };
    expect(todayOf(data)?.dailyOn).toBe('2026-12-27');
    expect(dailyEntries(data, 'today', false).map((e) => e.kind)).toEqual(['challenge']);
    const past = dailyEntries(data, 'previous', false);
    expect(past.map((e) => (e.kind === 'challenge' ? e.challenge.dailyOn : e.kind))).toEqual(['2026-12-26', '2026-12-25']);
    expect(dailyEntries({ ...data, more: true }, 'previous', false).at(-1)?.kind).toBe('more');
    expect(DAILY_PAGE).toBeGreaterThan(0);
  });

  it('offers to try again without an answer or without today, and says why', async () => {
    const none: DailyList = { list: null, more: false, day: '2026-12-27' };
    expect(dailyEntries(none, 'today', true)).toEqual([]);
    expect(dailyEntries(none, 'today', false)).toEqual([{ kind: 'retry' }]);
    const old: DailyList = { list: await (await service(['2026-12-20'])).challenges(), more: false, day: '2026-12-27' };
    expect(dailyEntries(old, 'today', false)).toEqual([{ kind: 'retry' }]);
    expect(dailyEntries(old, 'previous', false)).toHaveLength(1);
    expect(dailyEntries({ ...old, list: [] }, 'previous', false)).toEqual([{ kind: 'none' }]);
    expect(missingText(false)).not.toBe(missingText(true));
  });

  it('names a challenge by its date, marks the levels won, never shows the stored name', async () => {
    setLanguage('fr');
    const [c] = await (await service(['2026-12-27'])).challenges();
    const row = dailyRow({ kind: 'challenge', challenge: { ...c!, wonLevels: ['easy', 'normal'] } });
    expect(row.html).toContain('>27/12/26<');
    expect(row.html).toContain('★★');
    expect(row.html).not.toContain('seed-123');
    setLanguage('en');
  });

  it('previews a previous challenge as a mission: faces, map, name, facts, podium', async () => {
    const s = await service(['2026-12-27']);
    const [c] = await s.challenges();
    const map = (await s.get(c!.id))!;
    const look = { box: { x: 0, y: 0, w: 187, h: 168 }, scale: 6, armyColor: () => 0, portrait: () => null, level: 'hard' as const, me: null };
    const entry = { rank: 1, player: { id: 'a', name: 'Ann' }, days: 3, unitsLost: 0, timeMs: 60_000, at: '', verified: true };
    const full = challengePreviewHtml(c!, { ...look, map, board: [entry] });
    const at = ['ew-mslot', 'ew-matchup', 'ew-minimap', 'ew-pname', 'ew-pfacts', 'ew-pboard', 'ew-podium', 'Ann'].map((x) => full.indexOf(x));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(at[0]).toBeGreaterThanOrEqual(0);
    expect(full).toContain('Leaderboard · Hard');
    expect(full).not.toContain('ew-pwon');
    // Awaited: the same room for the matchup, the name and the facts, "loading" in the podium.
    const waiting = challengePreviewHtml(c!, { ...look, map: null, board: null });
    expect(waiting).not.toContain('ew-matchup');
    expect(waiting.match(/--room:\d+/)?.[0]).toBe(full.match(/--room:\d+/)?.[0]);
    expect(waiting).toContain('Loading…');
    expect(waiting).toContain('ew-pfacts');
    expect(challengePreviewHtml(c!, { ...look, map: null, board: '<down>' })).toContain('&#60;down&#62;');
  });

  it('marks the levels won at the end of the name’s line', async () => {
    setLanguage('fr');
    const [c] = await (await service(['2026-12-27'])).challenges();
    const html = challengePreviewHtml({ ...c!, wonLevels: ['normal'] }, { box: { x: 0, y: 0, w: 187, h: 168 }, scale: 6, armyColor: () => 0, portrait: () => null, map: null, level: 'normal', board: null, me: null });
    expect(html).toMatch(/<p class="ew-pname ew-pnamed">.*<span class="ew-pwon ew-mark"[^>]*aria-label="[^"]+"[^>]*>★ [^<]+<\/span><\/p>/);
    const many = challengePreviewHtml({ ...c!, wonLevels: ['easy', 'hard'] }, { box: { x: 0, y: 0, w: 187, h: 168 }, scale: 6, armyColor: () => 0, portrait: () => null, map: null, level: 'normal', board: null, me: null });
    expect(many).toContain('>★★ Difficile</span>');
    expect(many).toMatch(/aria-label="[^"]*Facile, Difficile"/);
    setLanguage('en');
  });

  it('names both sides under the matchup', () => {
    const html = sideNamesHtml(matchupSides(challenge.players));
    expect(html).toContain('Andy');
    expect(html).toContain('Max');
  });

  it('a page has Play and the level, no CO, variant, copy or free game', async () => {
    const s = await service(['2026-12-27']);
    const [c] = await s.challenges();
    const page: MapPage = await loadMapPage(s, c!.id, { level: 'hard', fixBugs: ['scoreWrap'], tab: 'map' }, null);
    const extras = { matchup: '', won: null, now: NOW, loading: false, wide: false };
    const spec = challengeSpec(page, null, '', extras);
    expect(spec.title).toBe(`Daily challenge ${ownDay}`);
    expect(spec.buttons.map((b) => b.id)).toEqual(['ranked', 'signIn']);
    expect(spec.lines.filter((l) => l.kind === 'pick').map((l) => l.kind === 'pick' && l.id)).toEqual(['level']);
    const board = challengeSpec({ ...page, tab: 'board' }, null, '', extras);
    expect(board.lines.filter((l) => l.kind === 'pick')).toHaveLength(1);
  });

  it('the first tab shows the podium of the level under its picker', async () => {
    const s = await service(['2026-12-27']);
    const [c] = await s.challenges();
    const loaded: MapPage = await loadMapPage(s, c!.id, { level: 'hard', fixBugs: [], tab: 'map' }, null);
    const entry = (rank: number) => ({ rank, player: { id: `p${rank}`, name: `Player ${rank}` }, days: rank, unitsLost: 0, timeMs: 60_000, at: '', verified: true });
    const page = { ...loaded, board: [1, 2, 3, 4].map(entry) };
    const html = (status: string, loading: boolean, p: MapPage = page) => {
      const spec = challengeSpec(p, null, status, { matchup: '', won: null, now: NOW, loading, wide: false });
      return { status: spec.status, lines: spec.lines.map((l) => (l.kind === 'text' ? l.html : l.id)) };
    };
    const shown = html('', false).lines;
    expect(shown[shown.indexOf('level') + 1]).toContain('Player 3');
    expect(shown.join()).not.toContain('Player 4');
    expect(html('Loading…', true).lines.join()).not.toContain('Player 1');
    expect(html('Loading…', true).status).toBe('');
    const failed = html('Offline', false, { ...page, board: null });
    expect(failed.lines.join()).toContain('Offline');
    expect(failed.status).toBe('');
  });

  it('a started game keeps its day: named by its date in the replace question and a cloud save', async () => {
    const s = await service(['2026-12-27']);
    const [c] = await s.challenges();
    const m = (await s.get(c!.id))!;
    const { setup, ranked } = await startMapRun(m, 'normal', null, undefined);
    expect(ranked.dailyOn).toBe('2026-12-27');
    const saved = { setup, log: [], ranked, startedAt: ranked.startedAt };
    const g = inProgressOf(saved, () => false)!;
    expect(g.dailyOn).toBe('2026-12-27');
    expect(replaceQuestion(g)).toContain(`Daily challenge ${ownDay}`);
    const read = readSavedGame(JSON.parse(JSON.stringify(saved)));
    expect(read.ok && read.value.ranked?.dailyOn).toBe('2026-12-27');
  });
});

describe('the main menu with one more entry', () => {
  // Logical screens of 390x844, 844x390, 667x375 and 1280x800, the two orientations of each shape.
  const screens = [{ w: 195, h: 422 }, { w: 422, h: 195 }, { w: 333, h: 187 }, { w: 426, h: 266 }, { w: 256, h: 160 }];
  const none = { top: 0, right: 0, bottom: 0, left: 0 };

  it.each(screens)('keeps its window on a $w x $h screen, over the plate, with and without Continue', (fit) => {
    for (const hasSave of [false, true]) {
      const l = menuLayout(fit, none, menuEntries(hasSave).length, { w: 112, h: 32 });
      expect(l.win.y).toBeGreaterThanOrEqual(0);
      expect(l.win.y + l.win.h).toBeLessThanOrEqual(fit.h - l.plate);
      expect(l.win.h).toBe(menuEntries(hasSave).length * l.row + 16);
    }
  });
});
