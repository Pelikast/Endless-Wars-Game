/** What the challenge of the day's screen shows (pure: state → html and list rows). */
import type { AiLevel } from '@awm/ai';
import { nextOpening, type ChallengeSummary, type LeaderboardEntry, type Profile, type PublishedMap } from '@awm/online';
import { t } from '../../i18n/index.js';
import { esc } from '../dom.js';
import { fighterName, matchupSides, type Sides } from '../matchup.js';
import { matchupPreviewHtml, type PreviewLook } from '../matchup-preview.js';
import { challengePodium } from '../podium.js';
import type { ListRow } from '../widgets/list.js';
import { timeLeft } from './date.js';
import { challengeDate, challengeName } from './label.js';

export const DAILY_TABS = ['today', 'previous'] as const;
export type DailyTab = (typeof DAILY_TABS)[number];

/** Challenges read at a time. */
export const DAILY_PAGE = 30;

export type DailyEntry = { kind: 'challenge'; challenge: ChallengeSummary } | { kind: 'retry' | 'more' | 'none' };

export interface DailyList {
  /** Newest first; null before the first answer or after a failed one. */
  list: ChallengeSummary[] | null;
  /** The last page read was full: there may be older ones. */
  more: boolean;
  /** The day current when the list was read. */
  day: string;
}

export const todayOf = (s: DailyList): ChallengeSummary | null => s.list?.find((c) => c.dailyOn === s.day) ?? null;

/** The rows of a tab; `loading`: nothing to choose while the first answer is awaited. */
export function dailyEntries(s: DailyList, tab: DailyTab, loading: boolean): DailyEntry[] {
  if (!s.list) return loading ? [] : [{ kind: 'retry' }];
  if (tab === 'today') {
    const today = todayOf(s);
    return [today ? { kind: 'challenge', challenge: today } : { kind: 'retry' }];
  }
  const past = s.list.filter((c) => c.dailyOn !== s.day).map((challenge): DailyEntry => ({ kind: 'challenge', challenge }));
  if (s.more) return [...past, { kind: 'more' }];
  return past.length ? past : [{ kind: 'none' }];
}

/** One star per level won, the mark of a challenge the player has beaten. */
const wonStars = (c: ChallengeSummary) => '★'.repeat(c.wonLevels.length);

export function dailyRow(e: DailyEntry): ListRow {
  if (e.kind === 'challenge') {
    const c = e.challenge;
    const won = c.wonLevels.length ? ` <span class="ew-count ew-mark" aria-label="${esc(wonText(c))}">${wonStars(c)}</span>` : '';
    // The date alone: a phone's list is too narrow for the whole name, and every row is a challenge.
    return { html: `<span class="ew-name">${esc(challengeDate(c.dailyOn))}</span>${won}`, cls: 'mapcard' };
  }
  if (e.kind === 'none') return { html: `<span class="ew-name">${esc(t('daily.noPrevious'))}</span>`, cls: 'off' };
  return { html: `<span class="ew-name ew-action">${esc(t(e.kind === 'more' ? 'daily.more' : 'daily.retry'))}</span>`, cmd: e.kind };
}

export const wonText = (c: ChallengeSummary) => t('daily.won', { levels: c.wonLevels.map((l) => t(`aiLevels.${l}`)).join(', ') });

export const nextText = (now: Date) => t('daily.next', timeLeft(now, nextOpening(now)));

/** Why today's challenge is not there: no server in this copy, or none stocked yet. */
export const missingText = (remote: boolean) => t(remote ? 'daily.none' : 'daily.noServer');

/** Size, base game, fog and weather of a challenge (the latter two when set). */
export function challengeFactsHtml(c: Pick<PublishedMap, 'width' | 'height' | 'base'> & Partial<Pick<PublishedMap, 'map'>>): string {
  const { map } = c;
  const weather = map?.randomWeather ? 'random' : map?.weather;
  const facts = [
    t('home.size', { w: c.width, h: c.height }),
    t(`games.${c.base}`),
    ...(map?.fog ? [t('home.fog')] : []),
    ...(weather && weather !== 'clear' ? [t('daily.weather', { weather: t(`editor.weathers.${weather}`) })] : []),
  ];
  return `<p class="ew-pfacts">${facts.map((f) => `<span>${esc(f)}</span>`).join('')}</p>`;
}

/** The levels won, short enough for the end of the name's line: their stars and the hardest one (all of them in the label). */
function wonMark(c: ChallengeSummary): string {
  // Easiest first.
  const hardest = c.wonLevels.at(-1);
  if (!hardest) return '';
  const label = esc(wonText(c));
  return `<span class="ew-pwon ew-mark" role="img" aria-label="${label}" title="${label}">${wonStars(c)} ${esc(t(`aiLevels.${hardest}`))}</span>`;
}

export interface ChallengePreviewLook extends PreviewLook {
  /** The challenge's map, once read. */
  map: PublishedMap | null;
  /** The leaderboard of `level`: null while it is awaited, a text when there is none to show. */
  level: AiLevel;
  board: readonly LeaderboardEntry[] | string | null;
  me: Profile | null;
}

/** A challenge's preview in the list, laid out as a campaign mission's: it has its final shape before the map is there. */
export function challengePreviewHtml(c: ChallengeSummary, look: ChallengePreviewLook): string {
  const { map, board } = look;
  const rows = typeof board === 'string' || !board ? board : challengePodium(board, look.me);
  return matchupPreviewHtml(
    {
      fight: map ? { sides: matchupSides(map.map.players), map: map.map } : null,
      name: `<p class="ew-pname ew-pnamed"><span class="ew-ptitle">${esc(challengeName(c.dailyOn))}</span>${wonMark(c)}</p>`,
      facts: challengeFactsHtml(map ?? c),
      board: { caption: `${t('missionBoard.open')} · ${t(`aiLevels.${look.level}`)}`, rows },
      holdRow: true,
    },
    look,
  );
}

/** The names under the two sides of the matchup (partners and allies joined), with who is who. */
export function sideNamesHtml(sides: Sides): string {
  const side = (i: 0 | 1) =>
    `<div class="ew-side"><span class="ew-pname">${esc(sides[i].map(fighterName).join(' + '))}</span><span class="ew-dim">${esc(t(i ? 'daily.computer' : 'daily.you'))}</span></div>`;
  return `<div class="ew-who">${side(0)}<b class="ew-vs">${esc(t('daily.versus'))}</b>${side(1)}</div>`;
}
