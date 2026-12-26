/**
 * A challenge's page: the shared map's page (leaderboard and marks, `ui/online/map-page.ts`) under its
 * date, whose first tab has the map, who plays, the level and Play. No CO, variant or copy to choose.
 */
import type { Profile } from '@awm/online';
import { esc } from '../dom.js';
import { t } from '../../i18n/index.js';
import { boardTab, levelLines, MAP_TABS, rankedButtons, rateTab, type MapPage } from '../online/map-page.js';
import { paraLine as para, textLine as text, type FormSpec } from '../widgets/form.js';
import { challengeName } from './label.js';
import { challengeFactsHtml, nextText, versusHtml, wonText, type Portrait } from './view.js';

export interface PageExtras {
  /** The minimap (html), drawn by the screen for the window's size. */
  mini: string;
  portrait: Portrait;
  /** The levels the player has won at, when any. */
  won: Parameters<typeof wonText>[0] | null;
  now: Date;
  /** A screen wider than tall is low: the level comes first, so that it shows without scrolling. */
  wide: boolean;
}

function challengeTab(p: MapPage, me: Profile | null, x: PageExtras): Pick<FormSpec, 'lines' | 'buttons' | 'focus'> {
  const overview = text(`<div class="ew-challenge"><div class="ew-chmap"><div class="ew-mini">${x.mini}</div>${challengeFactsHtml(p.map)}</div>${versusHtml(p.map.map.players, x.portrait)}</div>`);
  const lines = [
    ...(x.wide ? [...levelLines(p), overview] : [overview, ...levelLines(p)]),
    ...(x.won?.wonLevels.length ? [para(wonText(x.won), 'ew-ptext ew-mark')] : []),
    ...(me ? [] : [para(t('online.scoreWaits'), 'ew-ptext ew-dim')]),
    text(`<p class="ew-ptext ew-dim ew-next">${esc(nextText(x.now))}</p>`),
  ];
  return { lines, buttons: rankedButtons(me, t('home.play')), focus: 'ranked' };
}

export function challengeSpec(p: MapPage, me: Profile | null, status: string, x: PageExtras): FormSpec {
  const body = p.tab === 'board' ? { ...boardTab(p, me), buttons: rankedButtons(me, t('home.play')) } : p.tab === 'rate' ? rateTab(p, me, false) : challengeTab(p, me, x);
  const label = { map: 'daily.page', board: 'online.page.board', rate: 'online.page.rate' } as const;
  const tabs = { tabs: MAP_TABS.map((id) => ({ id, label: t(label[id]) })), current: p.tab };
  return { title: challengeName(p.map.dailyOn ?? ''), tabs, status, ...body };
}
