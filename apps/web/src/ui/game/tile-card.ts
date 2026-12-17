/** The plates at the bottom of a game, as in the games: the tile under the cursor and the unit on it. */
import { isProperty, tileAt, unitStats } from '@awm/engine';
import { visibleUnitAt } from '@awm/ai';
import { t } from '../../i18n/index.js';
import { terrainName, unitName } from '../../names.js';
import { hpText } from '../../game/hidden-hp.js';
import { esc } from '../dom.js';
import { iconHtml } from './icons.js';
import type { GameView } from './view.js';

/** A number with its icon, named for screen readers. */
const statHtml = (icon: 'hp' | 'fuel' | 'ammo' | 'flag', label: string, value: number | string) =>
  `<span class="gm-stat" aria-label="${esc(`${label} ${value}`)}">${iconHtml(icon)}${esc(String(value))}</span>`;

/**
 * The terrain (name, defence stars, capture points) and the unit seen on it (picture, name, HP,
 * fuel, ammunition). A tap opens the tile's info sheet. Empty between turns and at the end.
 */
export function tileCardHtml(v: GameView): string {
  const ctrl = v.ctrl;
  if (ctrl.mode.kind === 'turnStart' || ctrl.mode.kind === 'gameOver') return '';
  const s = ctrl.session.state;
  const [x, y] = ctrl.cursor;
  const tile = tileAt(s, x, y);
  const stars = ctrl.session.rules.terrains[tile.terrain]?.defenseStars ?? 0;
  const starIcons = Array.from({ length: Math.max(stars, 1) }, () => iconHtml(stars ? 'star' : 'nostar')).join('');
  let html = `<span class="gm-plate gm-tile"><b>${esc(terrainName(tile.terrain))}</b><span class="gm-line"><span class="gm-stars" aria-label="${esc(`${t('info.defense')} ${stars}`)}">${starIcons}</span>${
    isProperty(tile.terrain) ? statHtml('flag', t('info.capture'), tile.capturePoints) : ''
  }</span></span>`;
  const u = visibleUnitAt(s, ctrl.session.view(), x, y);
  if (u) {
    const st = unitStats(ctrl.session.rules, u.type);
    html += `<span class="gm-plate gm-unit" style="--army:${v.color(u.owner)}"><img class="gm-pic" src="${v.picture(u.type, u.owner)}" alt=""><span class="gm-unitbody"><b>${esc(unitName(u.type))}</b><span class="gm-line">${statHtml('hp', t('info.hp'), hpText(s, u, ctrl.session.viewerTeam()))}${statHtml(
      'fuel',
      t('info.fuel'),
      u.fuel,
    )}${st.ammo ? statHtml('ammo', t('info.ammo'), u.ammo) : ''}</span></span></span>`;
  }
  return `<button class="gm-card" data-cmd="info" title="${esc(t('hud.info'))}">${html}</button>`;
}
