/** A leaderboard result on one short line: rank letter and score when the board has them, then days, units lost and time. */
import type { Rank } from '@awm/engine';
import { t } from '../i18n/index.js';
import { esc } from './dom.js';
import { formatTime } from './online/text.js';
import { rankHtml, resultLine } from './rank.js';

export interface ResultFigures {
  /** Null (with the rank) on a versus map; a community map's board has neither. */
  score?: number | null;
  rank?: Rank | null;
  days: number;
  unitsLost: number;
  timeMs: number;
  verified: boolean;
}

/** 7×7, our own drawing: a skull in one colour, the text's, instead of a font's glyph that would not be pixel art. */
const SKULL = ['.XXXXX.', 'XXXXXXX', 'X..X..X', 'X..X..X', 'XXX.XXX', '.XXXXX.', '.X.X.X.'];

/** One rectangle per run of pixels, so that the edges stay sharp at every whole scale. */
const SKULL_PATH = SKULL.flatMap((row, y) => [...row.matchAll(/X+/g)].map((run) => `M${run.index} ${y}h${run[0].length}v1h-${run[0].length}z`)).join('');

const skullHtml = `<svg class="ew-skull" viewBox="0 0 7 7" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true"><path d="${SKULL_PATH}"/></svg>`;

/** The result in words, for a screen reader and the tooltip: the pieces on screen are too short to be read out. */
function sentence(r: ResultFigures): string {
  const parts = [
    r.rank ? t('score.rankOf', { rank: r.rank }) : '',
    r.score === undefined || r.score === null ? '' : String(r.score),
    resultLine(r),
    r.verified ? '' : t('online.notVerified'),
  ];
  return parts.filter(Boolean).join(' · ');
}

/**
 * The figures as cells of a leaderboard's columns (style sheet), empty ones included so that the rows
 * line up. `mark`: a result the server never checked gets a "?" (a full list, which explains it).
 */
export function figuresHtml(r: ResultFigures, mark = false): string {
  const cell = (cls: string, html: string) => `<span class="${cls}" aria-hidden="true">${html}</span>`;
  const label = esc(sentence(r));
  return `<span class="ew-figs" role="img" aria-label="${label}" title="${label}">${[
    cell('ew-frank', r.rank ? rankHtml(r.rank) : ''),
    cell('ew-fscore', String(r.score ?? '')),
    cell('ew-fdays ew-dim', esc(t('online.shortDays', { days: r.days }))),
    cell('ew-flost ew-dim', `${r.unitsLost}${skullHtml}`),
    cell('ew-ftime ew-dim', formatTime(r.timeMs)),
    cell('ew-fmark ew-dim', mark && !r.verified ? '?' : ''),
  ].join('')}</span>`;
}
