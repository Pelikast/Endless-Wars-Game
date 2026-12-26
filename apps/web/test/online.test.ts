import { afterEach, describe, expect, it, vi } from 'vitest';
import { OnlineError, type OnlineErrorCode, type PublishedMap } from '@awm/online';
import { DEMO_MAPS } from '../src/maps/index.js';
import { setLanguage, t, LANGUAGES } from '../src/i18n/index.js';
import { hasMark, mapPageSpec, stepOnMap, type MapPage, type MapTab } from '../src/ui/online/map-page.js';
import { formatTime, onlineErrorText, rejectedText } from '../src/ui/online/text.js';
import { confirmsDeletion, deleteAccountSpec, signInSpec } from '../src/ui/account.js';
import { esc } from '../src/ui/dom.js';
import { mapFactsHtml, mapSummaryHtml, publishSpec, searchSpec, stepIn } from '../src/ui/online/windows.js';
import { privacySectionHtml } from '../src/ui/privacy.js';
import { FormWindow, type FormSpec } from '../src/ui/widgets/form.js';

const map = DEMO_MAPS.island;
const owner = { id: 'u1', name: 'Ann' };
const published: PublishedMap = {
  id: 'm1',
  owner,
  name: 'Isle <b>',
  description: '',
  tags: ['fast'],
  base: 'aw2',
  custom: false,
  width: map.width,
  height: map.height,
  players: 2,
  version: 1,
  createdAt: '',
  updatedAt: '',
  plays: 3,
  ratings: 0,
  averages: { fun: null, balance: null, looks: null, difficulty: null },
  map,
};
const page: MapPage = { map: published, tab: 'map', level: 'normal', fixBugs: [], co: null, rating: { fun: 3 }, board: [] };
const ids = (spec: { buttons: { id: string }[] }) => spec.buttons.map((b) => b.id);
const picks = (spec: ReturnType<typeof mapPageSpec>) => spec.lines.flatMap((l) => (l.kind === 'pick' ? [l.id] : []));

describe('online windows', () => {
  it('steps through a list both ways, wrapping', () => {
    expect(stepIn(['a', 'b', 'c'], 'c', 1)).toBe('a');
    expect(stepIn(['a', 'b', 'c'], 'a', -1)).toBe('c');
  });

  it('asks for the code once it is sent', () => {
    const before = signInSpec({ email: 'a@b.c', codeSent: false }, false, '');
    expect(ids(before)).toEqual(['sendCode', 'privacy']);
    const after = signInSpec({ email: 'a@b.c', codeSent: true }, true, '');
    expect(ids(after)).toEqual(['sendCode', 'verify', 'privacy']);
    expect(after.focus).toBe('code');
  });

  it('keeps what is being searched and published', () => {
    const s = searchSpec({ text: 'naval', sort: 'new', base: '' });
    expect(s.lines[0]).toMatchObject({ kind: 'field', id: 'q', value: 'naval' });
    const p = publishSpec({ map, localId: 'x', id: 'm1', description: 'd', tags: 't' }, true, '');
    expect(p.lines.filter((l) => l.kind === 'field').map((l) => (l.kind === 'field' ? l.value : ''))).toEqual(['d', 't']);
  });

  it('sums a map up above a list: short marks, the status in the description place, everything escaped', () => {
    const m = { ...published, name: '<b>x</b>', description: 'Long <text>', tags: ['sea'], averages: { ...published.averages, fun: 4, difficulty: null } };
    const html = mapSummaryHtml(m);
    expect(html).toContain('&#60;b&#62;x&#60;/b&#62;');
    expect(html).toContain('Long &#60;text&#62;');
    expect(html).toContain('#sea');
    expect(html).toContain('Fun <b>4.0</b>');
    expect(html).toContain('aria-label="Difficulty —"');
    expect(html).not.toContain('/ 5');
    const busy = mapSummaryHtml(m, 'Loading…');
    expect(busy).toContain('role="status">Loading…');
    expect(busy).not.toContain('Long');
  });

  it("names a deleted author's map as by a deleted player, which nobody owns", () => {
    const orphan = { ...published, owner: null };
    expect(mapFactsHtml(orphan)).toContain('deleted player');
    expect(mapFactsHtml(published)).toContain('Ann');
    expect(ids(mapPageSpec({ ...page, map: orphan }, owner, '', ''))).toEqual(['ranked', 'free', 'edit', 'report']);
  });

  it('deletes the account only once the player typed their name', () => {
    const spec = deleteAccountSpec(owner, '');
    expect(ids(spec)).toEqual(['privacy', 'deleteAccount']);
    expect(spec.buttons.some((b) => b.primary)).toBe(false);
    expect(spec.lines.at(-1)).toMatchObject({ kind: 'field', id: 'name', value: '', submit: 'deleteAccount' });
    expect(spec.lines.some((l) => l.kind === 'text' && l.html.includes('Ann'))).toBe(true);
    expect(confirmsDeletion(' ann ', owner)).toBe(true);
    expect(confirmsDeletion('An', owner)).toBe(false);
    expect(confirmsDeletion('', owner)).toBe(false);
  });

  it("names the deletion button's place and the contact address on the privacy page", () => {
    expect(privacySectionHtml('delete')).toContain('Options → Account → Delete my account');
    expect(privacySectionHtml('contact')).toContain('href="mailto:endlesswars.thegame@gmail.com"');
    expect(privacySectionHtml('fan')).toContain('Unofficial');
  });

  it('writes times as a clock', () => {
    expect(formatTime(754000)).toBe('12:34');
    expect(formatTime(3_725_000)).toBe('1:02:05');
  });
});

describe("a shared map's page", () => {
  const bo = { id: 'u2', name: 'Bo' };
  const on = (tab: MapTab, me: typeof owner | null, more: Partial<MapPage> = {}) => mapPageSpec({ ...page, tab, ...more }, me, '', '');
  const html = (spec: FormSpec) => spec.lines.map((l) => (l.kind === 'text' ? l.html : '')).join('');

  it('has three tabs under the name of the map', () => {
    const spec = on('map', null);
    // The window escapes its title; the name is not repeated in the lines.
    expect(spec.title).toBe('Isle <b>');
    expect(html(spec)).not.toContain('Isle');
    expect(spec.tabs?.tabs.map((x) => x.id)).toEqual(['map', 'board', 'rate']);
    expect(on('rate', null).tabs?.current).toBe('rate');
  });

  it('offers on the Map tab the game, by who looks at it', () => {
    // Signed out, the game is played too: its score waits on the device for the sign-in.
    expect(ids(on('map', null))).toEqual(['ranked', 'signIn', 'free', 'edit']);
    expect(html(on('map', null))).toContain(esc(t('online.scoreWaits')));
    expect(picks(on('map', null))).toEqual(['level', 'variant', 'co']);
    // Only AW1 and AW2 maps have the original-or-fixed choice.
    expect(picks(on('map', null, { map: { ...published, base: 'awds' } }))).toEqual(['level', 'co']);
    expect(ids(on('map', bo))).toEqual(['ranked', 'free', 'edit', 'report']);
    expect(ids(on('map', owner))).toEqual(['ranked', 'free', 'edit', 'unpublish']);
  });

  it('shows the board of the same level and variant, with the way into the game', () => {
    const board = [{ rank: 1, player: bo, days: 9, unitsLost: 2, timeMs: 1000, at: '', verified: true }];
    const spec = on('board', bo, { board });
    expect(picks(spec)).toEqual(['level', 'variant']);
    expect(ids(spec)).toEqual(['ranked']);
    expect(html(spec)).toContain('class="ew-me"');
    expect(ids(on('board', null))).toEqual(['ranked', 'signIn']);
    expect(html(on('board', bo, { board: [{ ...board[0]!, verified: false }] }))).toContain(esc(t('online.notVerified')));
  });

  it('sends marks only once one is given', () => {
    const none = on('rate', bo, { rating: {} });
    expect(picks(none)).toEqual(['mark-fun', 'mark-balance', 'mark-looks', 'mark-difficulty']);
    expect(none.buttons).toEqual([expect.objectContaining({ id: 'sendRating', disabled: true })]);
    expect(html(none)).toContain('Give at least one mark, then send.');
    for (const key of ['fun', 'balance', 'looks', 'difficulty'] as const) expect(on('rate', bo, { rating: { [key]: 1 } }).buttons[0]?.disabled).toBe(false);
    expect(hasMark({})).toBe(false);
  });

  it('asks a signed-out player to sign in, and offers the maker nothing to send', () => {
    expect(ids(on('rate', null))).toEqual(['signIn']);
    expect(picks(on('rate', null))).toEqual([]);
    expect(ids(on('rate', owner))).toEqual([]);
    expect(html(on('rate', owner))).toContain('You cannot rate your own map.');
  });

  it('moves a mark back to none, and says when the board must be read again', () => {
    const p: MapPage = { ...page, rating: {} };
    expect(stepOnMap(p, 'mark-fun', 1)).toBe(false);
    expect(p.rating).toEqual({ fun: 1 });
    stepOnMap(p, 'mark-fun', -1);
    expect(p.rating).toEqual({});
    expect(stepOnMap(p, 'co', 1)).toBe(false);
    expect(stepOnMap(p, 'level', 1)).toBe(true);
    expect(stepOnMap(p, 'variant', 1)).toBe(true);
    // AW2 rules have three bugs to fix.
    expect(p.fixBugs).toEqual(['scoreWrap', 'phantomCargo', 'neutralCap']);
  });
});

describe('a window with tabs', () => {
  /** Enough of an element for the window's keys: what it drew, and nothing to focus. */
  const element = () => ({ innerHTML: '', scrollTop: 0, scrollHeight: 0, clientHeight: 0, addEventListener: () => {}, removeEventListener: () => {}, querySelector: () => null, querySelectorAll: () => [], classList: { toggle: () => {} } });
  const open = (spec: FormSpec) => {
    const el = element();
    const hooks = { step: vi.fn(), tab: vi.fn(), press: vi.fn(), close: vi.fn(), sound: vi.fn(), changed: vi.fn() };
    const form = new FormWindow(el as never, spec, hooks);
    return { el, hooks, form };
  };

  it('turns them with L and R, wrapping', () => {
    const { el, hooks, form } = open(mapPageSpec(page, null, '', ''));
    expect(el.innerHTML).toContain('role="tablist"');
    form.key('PageDown');
    form.key('PageUp');
    expect(hooks.tab.mock.calls).toEqual([['board'], ['rate']]);
    expect(form.hints()).toContain(t('mainMenu.hints.tabs'));
  });

  it('does nothing on a disabled button', () => {
    const { el, hooks, form } = open(mapPageSpec({ ...page, tab: 'rate', rating: {} }, { id: 'u2', name: 'Bo' }, '', ''));
    expect(el.innerHTML).toContain('aria-disabled="true"');
    // Down past the four marks to the button.
    for (let i = 0; i < 4; i++) form.key('ArrowDown');
    form.key('Enter');
    expect(hooks.press).not.toHaveBeenCalled();
  });

  it('has no tabs unless asked', () => {
    const { el, hooks, form } = open(signInSpec({ email: '', codeSent: false }, true, ''));
    form.key('PageDown');
    expect(hooks.tab).not.toHaveBeenCalled();
    expect(el.innerHTML).not.toContain('tablist');
  });
});

describe('what a refusal says', () => {
  const CODES: OnlineErrorCode[] = ['signedOut', 'notFound', 'notOwner', 'invalid', 'badCode', 'network', 'server'];
  // The message PostgreSQL gave a player who sent no mark.
  const RAW = 'new row for relation "ratings" violates check constraint "ratings_check"';
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {});

  afterEach(() => {
    vi.restoreAllMocks();
    setLanguage('en');
  });

  it('never says the server\'s own words, in any language', () => {
    const log = quiet();
    for (const lang of Object.keys(LANGUAGES) as (keyof typeof LANGUAGES)[]) {
      setLanguage(lang);
      for (const code of CODES) {
        const s = onlineErrorText(new OnlineError(code, RAW));
        expect(s).not.toContain('ratings');
        expect(s).not.toMatch(/^online\./);
      }
      expect(onlineErrorText(new OnlineError('invalid', RAW))).toBe(t('online.errors.invalid'));
      expect(onlineErrorText(new Error(RAW))).toBe(t('online.errors.server'));
      expect(rejectedText('aiMismatch')).not.toContain('aiMismatch');
      for (const reason of ['rating', 'version', 'days', 'issue.cargo']) expect(onlineErrorText(new OnlineError('invalid', reason))).not.toBe(t('online.errors.invalid'));
    }
    // The words are kept for a problem report.
    expect(log).toHaveBeenCalledWith(expect.any(String), RAW);
  });

  it('keeps the general sentence of a battle for its technical checks', () => {
    expect(onlineErrorText(new OnlineError('invalid', 'desync'))).toBe(t('online.reasons.technical'));
  });
});
