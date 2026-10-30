/** A mission's rank and record as the campaign list and the end-of-mission window show them. */
import type { RomMission } from '@awm/rom';
import type { Rank } from '../game/mission-score.js';
import { rankRule } from '../game/rank-adjust.js';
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

/** The par line of a mission not played yet; a relaxed par shows the game's beside it. */
export function parLines(m: Pick<RomMission, 'id' | 'rank'>): string[] {
  const rule = rankRule(m);
  if (!rule || !m.rank) return [];
  return [rule.par === m.rank.par ? t('score.par', { n: rule.par }) : t('score.parAdjusted', { n: rule.par, game: m.rank.par })];
}
