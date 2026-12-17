/** The top plate of a game: army and CO, day, funds, the power meter and the turn's commands. */
import { powerCost, tagPartnerCost, type GameState, type Player } from '@awm/engine';
import { MatchSession } from '../../game/match-session.js';
import type { GameSession } from '../../game/session.js';
import { t } from '../../i18n/index.js';
import { armyName, coName } from '../../names.js';
import { esc } from '../dom.js';
import { orderUnderway, playerAt, type GameView } from './view.js';

/** One cell of a meter, filled to `fill` (0 to 1); a Super CO Power's stars are the big ones. */
const cellHtml = (fill: number, big: boolean) => `<i class="gm-star${big ? ' big' : ''}" style="--f:${(fill * 100).toFixed(0)}%"></i>`;

/** The CO's meter: a cell per star, filled by the charge. */
function meterHtml(s: GameState, session: GameSession, p: Player): string {
  const co = p.co;
  if (!co) return '';
  const stars = co.superStars || co.powerStars;
  const star = stars ? powerCost(s, session.rules, p.index, co.superStars ? 'superPower' : 'power') / stars : 0;
  const cells = Array.from({ length: stars }, (_, i) => cellHtml(star ? Math.max(0, Math.min(1, (p.charge - i * star) / star)) : 0, i >= co.powerStars));
  let html = `<span class="gm-meter" role="img" aria-label="${esc(t('hud.power'))}">${cells.join('')}</span>`;
  if (p.tag) {
    // The partner's own meter (filled to its Super CO Power cost).
    const cost = tagPartnerCost(s, session.rules, p.index);
    html += `<span class="gm-meter tag" role="img" aria-label="${esc(t('hud.partner', { co: coName(p.tag.co.id) }))}">${cellHtml(cost ? Math.min(1, p.tag.charge / cost) : 0, true)}</span>`;
  }
  return html;
}

/** The power now on, or the strongest one ready (the others are in the game menu): one line, one button at most. */
function powerStateHtml(v: GameView, p: Player, busy: boolean): string {
  const active = p.tagHalf ? 'hud.tagActive' : p.powerState === 'power' ? 'hud.powerActive' : p.powerState === 'superPower' ? 'hud.superActive' : null;
  if (active) return `<span class="gm-active">${esc(t(active))}</span>`;
  if (busy) return '';
  const ready = v.ctrl.canTagPower() ? 'tagPower' : v.ctrl.canPower('superPower') ? 'superPower' : v.ctrl.canPower('power') ? 'power' : null;
  return ready ? `<button class="gm-cmd pow" data-cmd="${ready}">${esc(t(`hud.${ready}`))}</button>` : '';
}

/** The time left of a real-time limit (Dual Strike's top screen shows it the same way, minutes then seconds). */
const clockHtml = (clock: string | null) => (clock === null ? '' : `<span class="gm-clock" role="timer">${esc(clock)}</span>`);

/** The HD-2D board's top view button: a grid seen from above, its name beside it where there is room. */
function topViewHtml(): string {
  const name = esc(t('hud.topView'));
  return `<button class="gm-cmd top-view" data-cmd="topView" aria-label="${name}" title="${name} (T)"><i class="icon" aria-hidden="true"></i><span class="label">${name}</span></button>`;
}

/**
 * The plate: on a phone held upright two rows (who plays and the commands, then the day, funds
 * and power), else one row. `topView`: the HD-2D board is on screen; `clock`: the mission's clocks
 * (a real-time limit's time left, the battle satellite's HP and charge).
 */
export function hudHtml(v: GameView, topView: boolean, clock: string | null = null): string {
  const { session } = v.ctrl;
  const s = session.state;
  const p = playerAt(s, s.current);
  const busy = orderUnderway(v.ctrl);
  const co = (p.co ? coName(p.co.id) : t('home.noCo')) + (p.tag ? ` / ${coName(p.tag.co.id)}` : '');
  const power = p.co && session.rules.general.powers ? meterHtml(s, session, p) + powerStateHtml(v, p, busy) : '';
  const off = busy ? ' disabled' : '';
  const funds = session instanceof MatchSession && session.fundsWithheld(p.index) ? '?' : v.num.format(p.funds);
  return `<div class="gm-plate gm-hudplate">
    <div class="gm-who" style="--army:${v.color(p.index)}"><b>${esc(armyName(p.army))}</b><span>${esc(co)}</span></div>
    <div class="gm-stats"><span>${esc(t('hud.day', { n: s.day }))}</span><span class="gm-funds">${esc(t('hud.funds', { n: funds }))}</span>${clockHtml(clock)}</div>
    <div class="gm-power">${power}</div>
    <div class="gm-view"><span class="fps" hidden></span>${topView ? topViewHtml() : ''}</div>
    <div class="gm-cmds"><button class="gm-cmd" data-cmd="menu"${busy && v.ctrl.mode.kind !== 'remote' ? ' disabled' : ''}>${esc(t('hud.menu'))}</button><button class="gm-cmd primary" data-cmd="endTurn"${off}>${esc(t('hud.endTurn'))}</button></div>
  </div>`;
}
