/** The end-of-game window: who won and, after a ranked mission, its rank, three scores and record. */
import type { MissionScore } from '@awm/engine';
import { t } from '../i18n/index.js';
import type { MissionRecord } from '../records.js';
import { gameStyle } from './game/scale.js';
import { esc } from './dom.js';
import { rankHtml, resultLine } from './rank.js';
import { inviteHtml } from './sign-in-invite.js';

/** A won mission's score, and the record it is measured against. */
export interface MissionResult {
  score: MissionScore;
  /** This victory: days, units lost, time. */
  result: Pick<MissionRecord, 'days' | 'unitsLost' | 'timeMs'>;
  /** The mission's best result, this one when `best`; null when nothing is kept and this game cannot be (a customised one). */
  record: MissionRecord | null;
  best: boolean;
}

export interface GameEnd {
  title: string;
  /** "Orange Star wins!" (absent on a draw). */
  winner: string | null;
  /** CSS colour of the winning army. */
  color: string;
  days: number;
  /** The challenge of the day played, by its name; its page is where leaving leads. */
  challenge: string | null;
  mission: MissionResult | null;
  /** A ranked online game's state (sent, checked, rank). */
  status: string | null;
  /** The player lost: Try again comes first. */
  lost: boolean;
  /** A won mission of a series that goes on: Next mission comes first. */
  next: boolean;
  /** Play again (or Retry) is offered: not in an online battle. */
  again: boolean;
  /** Signed out on a game with a leaderboard: the invitation, with the games waiting on this device. */
  invite: number | null;
}

/** The buttons, the likeliest choice first (`data-cmd` next / replay / quit). */
function buttonsHtml(e: GameEnd): string {
  const button = (cmd: string, key: string, primary: boolean) => `<button class="ew-btn${primary ? ' primary' : ''}" data-cmd="${cmd}">${esc(t(key))}</button>`;
  const first = e.next ? button('next', 'victory.next', true) : '';
  const again = e.again ? button('replay', e.lost ? 'victory.retry' : 'victory.again', !e.next) : '';
  return `${first}${again}${button('quit', e.challenge ? 'daily.toBoard' : 'victory.home', !e.next && !e.again)}`;
}

/** Ten cells per score, as a console gauge: whole cells, the number gives the exact value. */
function gaugeHtml(key: 'speed' | 'power' | 'technique', value: number): string {
  const cells = Array.from({ length: 10 }, (_, i) => `<i${i < Math.round(value / 10) ? ' class="on"' : ''}></i>`).join('');
  return `<div class="ew-gauge"><span>${esc(t(`score.${key}`))}</span><span class="ew-cells" aria-hidden="true">${cells}</span><output>${value}</output></div>`;
}

function missionHtml(m: MissionResult): string {
  const { score } = m;
  const record = !m.record ? '' : m.best ? t('score.newRecord') : t('score.record', { rank: m.record.rank, score: m.record.score });
  return `<div class="ew-rscore">
      <div class="ew-rrank"><span>${esc(t('score.rank'))}</span>${rankHtml(score.rank, 'big')}</div>
      <div class="ew-gauges">${gaugeHtml('speed', score.speed)}${gaugeHtml('power', score.power)}${gaugeHtml('technique', score.technique)}
        <div class="ew-gauge total"><span>${esc(t('score.total'))}</span><output>${score.total}</output></div></div>
    </div>
    <p class="ew-dim">${esc(resultLine(m.result))}</p>
    ${record ? `<p class="${m.best ? 'ew-status' : 'ew-dim'}">${esc(record)}</p>` : ''}`;
}

/** The window over the board at the end of a game. */
export function gameEndHtml(e: GameEnd): string {
  // The invitation says the score is kept: the line saying so is not repeated under it.
  const status = e.invite !== null && e.status === t('online.keptSignedOut') ? null : e.status;
  return `<div class="gm-screen victory ew-end" style="--army:${e.color}"><div class="ew" style="${gameStyle()}"><div class="ew-win ew-endwin" role="dialog" aria-label="${esc(e.title)}">
    <h1>${esc(e.title)}</h1>
    ${e.challenge ? `<p class="ew-dim">${esc(e.challenge)}</p>` : ''}
    ${e.winner ? `<p class="ew-endarmy">${esc(e.winner)}</p>` : ''}
    ${e.mission ? missionHtml(e.mission) : `<p>${esc(t('victory.days', { n: e.days }))}</p>`}
    ${status ? `<p class="ew-status" role="status">${esc(status)}</p>` : ''}
    ${e.invite === null ? '' : inviteHtml(e.invite)}
    <div class="ew-endbtns">${buttonsHtml(e)}</div>
  </div></div></div>`;
}
