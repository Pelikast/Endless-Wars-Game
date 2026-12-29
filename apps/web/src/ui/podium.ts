/** The podium of a leaderboard (pure): its three best, one line each, in a block of fixed height. */
import type { LeaderboardEntry, MissionLeaderboardEntry, Profile } from '@awm/online';
import { t } from '../i18n/index.js';
import { esc } from './dom.js';
import { formatTime } from './online/text.js';
import { rankHtml } from './rank.js';

const PLACES = 3;

export interface PodiumRow {
  place: number;
  name: string;
  /** The figures at the right (html). */
  value: string;
  mine: boolean;
  verified: boolean;
}

const daysAndTime = (e: { days: number; timeMs: number }) => esc(t('online.shortResult', { days: e.days, time: formatTime(e.timeMs) }));

export const challengePodium = (board: readonly LeaderboardEntry[], me: Profile | null): PodiumRow[] =>
  board.map((e) => ({ place: e.rank, name: e.player.name, value: daysAndTime(e), mine: e.player.id === me?.id, verified: e.verified }));

/** A mission with a score shows rank and points; a versus map has neither. */
export const missionPodium = (entries: readonly MissionLeaderboardEntry[], me: Profile | null): PodiumRow[] =>
  entries.map((e) => ({
    place: e.position,
    name: e.player.name,
    value: e.score === null ? daysAndTime(e) : `${e.rank ? `${rankHtml(e.rank)} ` : ''}${esc(t('missionBoard.points', { score: e.score }))}`,
    mine: e.player.id === me?.id,
    verified: e.verified,
  }));

/**
 * The three best of `board`; null while it loads, a text in its place (an error). The player's own
 * line lower down is left to the full leaderboard.
 */
export function podiumHtml(board: readonly PodiumRow[] | string | null): string {
  const rows = typeof board === 'string' || !board ? [] : board.filter((r) => r.place <= PLACES).slice(0, PLACES);
  if (!rows.length) {
    const message = typeof board === 'string' ? board : t(board ? 'online.noScores' : 'online.loading');
    return `<div class="ew-podium"><p role="status">${esc(message)}</p></div>`;
  }
  const lines = rows.map((r) => {
    const cls = [r.mine ? 'ew-me' : '', r.verified ? '' : 'unverified'].filter(Boolean).join(' ');
    const title = r.verified ? '' : ` title="${esc(t('online.notVerified'))}"`;
    return `<li${cls ? ` class="${cls}"` : ''}${title}><b class="ew-medal p${r.place}">${r.place}</b><span class="ew-podname">${esc(r.name)}</span><span class="ew-podvalue">${r.value}</span></li>`;
  });
  return `<ol class="ew-podium">${lines.join('')}</ol>`;
}
