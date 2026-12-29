/**
 * A challenge's page: the shared map's page (leaderboard and marks, `ui/online/map-page.ts`) under its
 * date, whose first tab has who plays around the map, the level, its podium and Play. No CO, variant or copy to choose.
 */
import type { Profile } from '@awm/online';
import { esc } from '../dom.js';
import { t } from '../../i18n/index.js';
import { boardTab, levelLines, MAP_TABS, rankedButtons, rateTab, type MapPage } from '../online/map-page.js';
import { paraLine as para, textLine as text, type FormSpec } from '../widgets/form.js';
import { matchupSides } from '../matchup.js';
import { challengePodium, podiumHtml } from '../podium.js';
import { challengeName } from './label.js';
import { challengeFactsHtml, nextText, sideNamesHtml, wonText } from './view.js';

export interface PageExtras {
  /** The two sides' faces around the minimap (html), drawn by the screen for the window's size. */
  matchup: string;
  /** The levels the player has won at, when any. */
  won: Parameters<typeof wonText>[0] | null;
  now: Date;
  /** The page or its leaderboard is being read: the podium says so, in place of the last level's. */
  loading: boolean;
  /** A screen wider than tall is low: the wait for the next challenge stands in the other column. */
  wide: boolean;
}

/** Who plays and the map's facts, then the level and its podium; side by side on a wide screen (daily.css). */
function challengeTab(p: MapPage, me: Profile | null, status: string, x: PageExtras): Pick<FormSpec, 'lines' | 'buttons' | 'focus'> {
  const next = `<p class="ew-ptext ew-dim ew-next">${esc(nextText(x.now))}</p>`;
  const overview = text(`<div class="ew-chleft">${x.matchup}${sideNamesHtml(matchupSides(p.map.map.players))}${challengeFactsHtml(p.map)}${x.wide ? next : ''}</div>`);
  const board = x.loading ? null : p.board ? challengePodium(p.board, me) : status || [];
  const lines = [
    overview,
    ...levelLines(p),
    text(podiumHtml(board)),
    ...(x.won?.wonLevels.length ? [para(wonText(x.won), 'ew-ptext ew-mark')] : []),
    ...(me ? [] : [para(t('online.scoreWaits'), 'ew-ptext ew-dim')]),
    ...(x.wide ? [] : [text(next)]),
  ];
  return { lines, buttons: rankedButtons(me, t('home.play')), focus: 'ranked' };
}

export function challengeSpec(p: MapPage, me: Profile | null, status: string, x: PageExtras): FormSpec {
  const body = p.tab === 'board' ? { ...boardTab(p, me), buttons: rankedButtons(me, t('home.play')) } : p.tab === 'rate' ? rateTab(p, me, false) : challengeTab(p, me, status, x);
  // On the first tab the podium says what it waits for, or why it has nothing: no line above, which would push the page.
  const said = p.tab === 'map' && (x.loading || !p.board) ? '' : status;
  const label = { map: 'daily.page', board: 'online.page.board', rate: 'online.page.rate' } as const;
  const tabs = { tabs: MAP_TABS.map((id) => ({ id, label: t(label[id]) })), current: p.tab };
  return { title: challengeName(p.map.dailyOn ?? ''), tabs, status: said, ...body };
}
