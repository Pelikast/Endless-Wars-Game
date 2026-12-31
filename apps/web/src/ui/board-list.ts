/** A full leaderboard (pure), of a mission or of a shared map: one line per entry, the player's own highlighted. */
import type { LeaderboardEntry, MissionLeaderboardEntry, Profile } from '@awm/online';
import { t } from '../i18n/index.js';
import { esc } from './dom.js';
import { figuresHtml } from './result-figures.js';

/** The entries in order; a gap before the player's own place when it is below the others. */
export function boardListHtml(entries: readonly (LeaderboardEntry | MissionLeaderboardEntry)[], me: Profile | null): string {
  if (!entries.length) return `<p class="ew-ptext ew-dim">${esc(t('online.noScores'))}</p>`;
  let last = 0;
  const rows = entries.map((e) => {
    // A mission's entry says its place as `position` (its `rank` is the letter), a map's as `rank`.
    const mission = 'position' in e;
    const place = mission ? e.position : e.rank;
    const gap = place > last + 1 ? '<li class="ew-dim ew-gap" aria-hidden="true">…</li>' : '';
    last = place;
    const figures = figuresHtml(mission ? e : { ...e, rank: null }, true);
    return `${gap}<li${e.player.id === me?.id ? ' class="ew-me"' : ''}><b>${esc(`${place}. ${e.player.name}`)}</b>${figures}</li>`;
  });
  const legend = entries.every((e) => e.verified) ? '' : `<p class="ew-ptext ew-dim">${esc(t('online.unverifiedLegend'))}</p>`;
  return `<ol class="ew-plist ew-board">${rows.join('')}</ol>${legend}`;
}
