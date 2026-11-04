/** A mission's rank and record as the campaign list and the end-of-mission window show them. */
import type { RomMission } from '@awm/rom';
import type { Rank } from '../game/mission-score.js';
import { t } from '../i18n/index.js';
import type { MissionRecord } from '../records.js';
import { esc } from './dom.js';
import { formatTime } from './online/text.js';

/** The rank letter in its colour (`.ew-rank.r-S`…). */
export const rankHtml = (rank: Rank, cls = '') => `<b class="ew-rank r-${rank}${cls ? ` ${cls}` : ''}" aria-label="${esc(t('score.rankOf', { rank }))}">${rank}</b>`;

/** Days, units lost and time of a result, on one line. */
export const resultLine = (r: Pick<MissionRecord, 'days' | 'unitsLost' | 'timeMs'>) =>
  t('online.score', { days: r.days, lost: r.unitsLost, time: formatTime(r.timeMs) });

/** The record's two lines: rank and score, then days, losses and time. */
export function recordLines(r: MissionRecord): string[] {
  return [t('score.record', { rank: r.rank, score: r.score }), resultLine(r)];
}

/** The par line of a mission not played yet: the game's own par (Normal keeps each game's ranks, owner, 03/11/2026). */
export function parLines(m: Pick<RomMission, 'rank'>): string[] {
  return m.rank ? [t('score.par', { n: m.rank.par })] : [];
}
