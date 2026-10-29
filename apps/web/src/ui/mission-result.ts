/** The end-of-game window: who won and, after a ranked mission, its rank, three scores and record. */
import type { MissionScore } from '../game/mission-score.js';
import { t } from '../i18n/index.js';
import type { MissionRecord } from '../records.js';
import { consoleStyle } from './console.js';
import { esc } from './dom.js';
import { rankHtml, resultLine } from './rank.js';

/** A won mission's score, and the record it is measured against. */
export interface MissionResult {
  score: MissionScore;
  /** This victory: days, units lost, time. */
  result: Pick<MissionRecord, 'days' | 'unitsLost' | 'timeMs'>;
  /** The mission's best result, this one when `best`. */
  record: MissionRecord;
  best: boolean;
}

export interface GameEnd {
  title: string;
  /** "Orange Star wins!" (absent on a draw). */
  winner: string | null;
  /** CSS colour of the winning army. */
  color: string;
  days: number;
  mission: MissionResult | null;
  /** A ranked online game's state (sent, checked, rank). */
  status: string | null;
}

/** Ten cells per score, as a console gauge: whole cells, the number gives the exact value. */
function gaugeHtml(key: 'speed' | 'power' | 'technique', value: number): string {
  const cells = Array.from({ length: 10 }, (_, i) => `<i${i < Math.round(value / 10) ? ' class="on"' : ''}></i>`).join('');
  return `<div class="ew-gauge"><span>${esc(t(`score.${key}`))}</span><span class="ew-cells" aria-hidden="true">${cells}</span><output>${value}</output></div>`;
}

function missionHtml(m: MissionResult): string {
  const { score } = m;
  const record = m.best ? t('score.newRecord') : t('score.record', { rank: m.record.rank, score: m.record.score });
  return `<div class="ew-rscore">
      <div class="ew-rrank"><span>${esc(t('score.rank'))}</span>${rankHtml(score.rank, 'big')}</div>
      <div class="ew-gauges">${gaugeHtml('speed', score.speed)}${gaugeHtml('power', score.power)}${gaugeHtml('technique', score.technique)}
        <div class="ew-gauge total"><span>${esc(t('score.total'))}</span><output>${score.total}</output></div></div>
    </div>
    <p class="ew-dim">${esc(resultLine(m.result))}</p>
    <p class="${m.best ? 'ew-status' : 'ew-dim'}">${esc(record)}</p>`;
}

/** The window over the board at the end of a game (`data-cmd` replay / quit). */
export function gameEndHtml(e: GameEnd): string {
  return `<div class="screen victory ew-end" style="--army:${e.color}"><div class="ew" style="${consoleStyle()}"><div class="ew-win ew-endwin" role="dialog" aria-label="${esc(e.title)}">
    <h1>${esc(e.title)}</h1>
    ${e.winner ? `<p class="ew-endarmy">${esc(e.winner)}</p>` : ''}
    ${e.mission ? missionHtml(e.mission) : `<p>${esc(t('victory.days', { n: e.days }))}</p>`}
    ${e.status ? `<p class="ew-status" role="status">${esc(e.status)}</p>` : ''}
    <div class="ew-endbtns"><button class="ew-btn primary" data-cmd="replay">${esc(t('victory.again'))}</button><button class="ew-btn" data-cmd="quit">${esc(t('victory.home'))}</button></div>
  </div></div></div>`;
}
