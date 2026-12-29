/**
 * A shared map's page: three tabs of one window (the map and how to play it, its leaderboard, the
 * player's marks), what each holds (pure: state → `FormSpec`), and what its pickers and buttons do.
 */
import { AI_LEVELS, type AiLevel } from '@awm/ai';
import { enabledBugFixes, toggleBugFixGroup, type BugFixId } from '@awm/engine';
import { OnlineError, RATING_KEYS, type LeaderboardEntry, type OnlineService, type Profile, type PublishedMap, type Rating, type RatingKey } from '@awm/online';
import { coChoices, hasBugVariant } from '../../game/setup-draft.js';
import { t } from '../../i18n/index.js';
import { coLabel } from '../../names.js';
import { esc } from '../dom.js';
import { bugFixesLine, bugFixesSpec, groupOfLine } from '../setup/bug-fixes.js';
import { formButton as button, paraLine as para, textLine as text, type FormLine, type FormSpec } from '../widgets/form.js';
import { formatTime, withVerification } from './text.js';
import { mapFactsHtml, stepIn } from './windows.js';

export const MAP_TABS = ['map', 'board', 'rate'] as const;
export type MapTab = (typeof MAP_TABS)[number];

/** What the screen keeps while the page is open. */
export interface MapPage {
  map: PublishedMap;
  tab: MapTab;
  /** Level, variant and CO are one state: the Map tab's ranked game and the Leaderboard tab read the same. */
  level: AiLevel;
  /**
   * The bugs the player wants fixed, those of other games' rules included (kept for their maps): read
   * it through `pageBugFixes`. Only AW1 and AW2 maps have the choice.
   */
  fixBugs: readonly BugFixId[];
  /** The bugs' submenu is over the page. */
  fixMenu?: boolean;
  /** The variant `board` was read for. */
  boardFixed?: boolean;
  co: string | null;
  /** The player's own marks, sent with "Send my marks". */
  rating: Rating;
  board: LeaderboardEntry[] | null;
}

/** The CO choices for a ranked game on `m` ('' = none). */
const rankedCos = (m: PublishedMap) => ['', ...coChoices(m.base)];

/** "★★★☆☆" for a mark of 3, "—" while not given. */
const stars = (n: number) => (n ? '★'.repeat(n) + '☆'.repeat(5 - n) : '—');

const MARK_STEPS = [0, 1, 2, 3, 4, 5];

/** Pick ids of the marks (`mark-fun`...) back to their key. */
const markOf = (id: string): RatingKey | undefined => RATING_KEYS.find((k) => id === `mark-${k}`);

/** The database takes a rating with at least one mark, any one of them. */
export const hasMark = (rating: Rating): boolean => RATING_KEYS.some((k) => rating[k]);

/** The way into a ranked game, and signed out to the sign-in that will send its score. */
export const rankedButtons = (me: Profile | null, play = t('online.playRanked')) => [button('ranked', play, true), ...(me ? [] : [button('signIn', t('online.signIn'))])];

type Body = Pick<FormSpec, 'lines' | 'buttons' | 'focus'>;

/** A challenge of the day is ranked in the original variant only: no switch. */
const hasVariant = (m: PublishedMap) => !m.dailyOn && hasBugVariant(m.base);

/** The fixes a ranked game on this map would have. */
const pageBugFixes = (p: Pick<MapPage, 'map' | 'fixBugs'>): BugFixId[] => (hasVariant(p.map) ? enabledBugFixes(p.fixBugs, p.map.base) : []);

export function levelLines(p: MapPage): FormLine[] {
  return [{ kind: 'pick', id: 'level', label: t('home.level'), value: t(`aiLevels.${p.level}`) }, ...(hasVariant(p.map) ? [bugFixesLine('bugs', p.fixBugs, p.map.base)] : [])];
}

/** `mini` is the minimap (html), drawn by the screen for the window's size. */
function mapTab(p: MapPage, me: Profile | null, own: boolean, mini: string): Body {
  const lines: FormLine[] = [
    text(`<div class="ew-mini ew-pagemini">${mini}</div>${mapFactsHtml(p.map)}`),
    text(`<h3 class="ew-formhead">${esc(t('online.ranked'))}</h3>`),
    para(t('online.rankedHint'), 'ew-ptext ew-dim'),
    ...levelLines(p),
    { kind: 'pick', id: 'co', label: t('online.yourCo'), value: p.co ? coLabel(p.co) : t('home.noCo') },
  ];
  if (!me) lines.push(para(t('online.scoreWaits'), 'ew-ptext ew-dim'));
  const buttons = [...rankedButtons(me), button('free', t('online.playFree')), button('edit', t('online.editCopy'))];
  if (own) buttons.push(button('unpublish', t('online.unpublish')));
  else if (me) buttons.push(button('report', t('online.report')));
  return { lines, buttons, focus: 'ranked' };
}

function boardHtml(board: LeaderboardEntry[] | null, me: Profile | null): string {
  if (!board?.length) return `<p class="ew-ptext ew-dim">${esc(t('online.noScores'))}</p>`;
  const rows = board
    .map((e) => {
      const score = withVerification(t('online.score', { days: e.days, lost: e.unitsLost, time: formatTime(e.timeMs) }), e.verified);
      return `<li${e.player.id === me?.id ? ' class="ew-me"' : ''}><b>${esc(`${e.rank}. ${e.player.name}`)}</b> <span class="ew-dim">${esc(score)}</span></li>`;
    })
    .join('');
  return `<ol class="ew-plist ew-board">${rows}</ol>`;
}

export const boardTab = (p: MapPage, me: Profile | null): Body => ({
  lines: [...levelLines(p), text(boardHtml(p.board, me))],
  buttons: rankedButtons(me),
  focus: 'level',
});

export function rateTab(p: MapPage, me: Profile | null, own: boolean): Body {
  if (!me) return { lines: [para(t('online.signInToRate'))], buttons: [button('signIn', t('online.signIn'), true)], focus: 'signIn' };
  if (own) return { lines: [para(t('online.reasons.ownMap'))], buttons: [] };
  const marked = hasMark(p.rating);
  const lines: FormLine[] = [
    para(t(marked ? 'online.rateReady' : 'online.rateNeedsMark')),
    ...RATING_KEYS.map((k): FormLine => ({ kind: 'pick', id: `mark-${k}`, label: t(`online.marks.${k}`), value: stars(p.rating[k] ?? 0) })),
  ];
  return { lines, buttons: [{ ...button('sendRating', t('online.sendRating'), true), disabled: !marked }], focus: `mark-${RATING_KEYS[0]}` };
}

export function mapPageSpec(p: MapPage, me: Profile | null, mini: string, status: string): FormSpec {
  if (p.fixMenu) return bugFixesSpec(p.fixBugs, p.map.base);
  const own = !!me && me.id === p.map.owner?.id;
  const body = p.tab === 'board' ? boardTab(p, me) : p.tab === 'rate' ? rateTab(p, me, own) : mapTab(p, me, own, mini);
  const tabs = { tabs: MAP_TABS.map((id) => ({ id, label: t(`online.page.${id}`) })), current: p.tab };
  return { title: p.map.name, tabs, status, ...body };
}

/** Reads the leaderboard of the page's level and variant. */
export async function loadBoard(service: Pick<OnlineService, 'leaderboard'>, p: MapPage): Promise<void> {
  const fixed = pageBugFixes(p).length > 0;
  p.board = await service.leaderboard(p.map.id, p.level, undefined, fixed);
  p.boardFixed = fixed;
}

/**
 * Reads the page of the map `id` on `tab`; `before`: the same page as it was, whose CO choice is
 * kept. Only AW1 and AW2 maps have a variant.
 */
export async function loadMapPage(service: OnlineService, id: string, want: { level: AiLevel; fixBugs: readonly BugFixId[]; tab: MapTab }, before: MapPage | null): Promise<MapPage> {
  const m = await service.get(id);
  if (!m) throw new OnlineError('notFound');
  const page: MapPage = { ...want, map: m, co: before ? before.co : (m.map.players[0]?.co ?? null), rating: {}, board: null };
  const [rating] = await Promise.all([service.myRating(id), loadBoard(service, page)]);
  page.rating = rating ?? {};
  return page;
}

/** Leaves the bugs' submenu; true when the leaderboard read is no longer the one of the choice. */
export function closeBugMenu(p: MapPage): boolean {
  p.fixMenu = false;
  return (pageBugFixes(p).length > 0) !== p.boardFixed;
}

/** A picker of the page moved; true when the leaderboard shown is no longer the right one. */
export function stepOnMap(p: MapPage, id: string, dir: 1 | -1): boolean {
  const mark = markOf(id);
  const group = groupOfLine(id, p.map.base);
  if (group) p.fixBugs = toggleBugFixGroup(p.fixBugs, group, p.map.base);
  else if (id === 'bugs') p.fixMenu = true;
  else if (mark) {
    // 0 = not given: that mark is left out when sending.
    const { [mark]: old = 0, ...rest } = p.rating;
    const n = stepIn(MARK_STEPS, old, dir);
    p.rating = n ? { ...rest, [mark]: n } : rest;
  } else if (id === 'co') p.co = stepIn(rankedCos(p.map), p.co ?? '', dir) || null;
  else {
    p.level = stepIn(AI_LEVELS, p.level, dir);
    return true;
  }
  return false;
}

/** What the page's buttons need from the screen. */
export interface MapPageActions {
  service: Pick<OnlineService, 'rate' | 'report' | 'unpublish'>;
  playRanked(m: PublishedMap, level: AiLevel, co: string | null, fixBugs: readonly BugFixId[]): Promise<void>;
  playFree(m: PublishedMap): void;
  edit(m: PublishedMap): void;
  /** Starts a game on `m`, asked first when another is in progress. */
  start(m: PublishedMap, go: () => void): void;
  signIn(page: MapPage): void;
  /** Runs a call to the service, its error shown in the window. */
  run(f: () => Promise<void>): Promise<void>;
  /** Asks first. */
  confirm(what: 'report' | 'unpublish', go: () => Promise<void>): void;
  say(status: string): void;
  reload(id: string): Promise<void>;
  /** The map is gone: the page closes and the lists are read again. */
  unpublished(): Promise<void>;
}

/** "Send my marks": the page is read again, with its new averages. */
export function sendRating(page: MapPage, a: Pick<MapPageActions, 'run' | 'reload' | 'say'> & { service: Pick<OnlineService, 'rate'> }): void {
  void a.run(async () => {
    await a.service.rate(page.map.id, page.rating);
    await a.reload(page.map.id);
    a.say(t('online.ratedOk'));
  });
}

export function pressOnMap(id: string, page: MapPage, a: MapPageActions): void {
  const m = page.map;
  if (id === 'ranked') a.start(m, () => void a.run(() => a.playRanked(m, page.level, page.co, page.fixBugs)));
  else if (id === 'signIn') a.signIn(page);
  else if (id === 'free') a.start(m, () => a.playFree(m));
  else if (id === 'edit') a.edit(m);
  else if (id === 'sendRating') sendRating(page, a);
  else if (id === 'report')
    a.confirm('report', async () => {
      await a.service.report(m.id, '');
      a.say(t('online.reportedOk'));
    });
  else if (id === 'unpublish')
    a.confirm('unpublish', async () => {
      await a.service.unpublish(m.id);
      await a.unpublished();
    });
}
