/** The plates at the bottom of a game, as in the games: the tile under the cursor and the unit on it. */
import { isProperty, tileAt, unitStats, type Unit } from '@awm/engine';
import { visibleUnitAt } from '@awm/ai';
import { shownCargo } from '../../game/cargo.js';
import { t } from '../../i18n/index.js';
import { terrainName, unitName } from '../../names.js';
import { hpText } from '../../game/hidden-hp.js';
import { esc } from '../dom.js';
import { iconHtml, statHtml } from './icons.js';
import type { GameView } from './view.js';

/** The units aboard, each as its picture and HP, named together for screen readers. */
function cargoHtml(v: GameView, units: Unit[]): string {
  if (!units.length) return '';
  const s = v.ctrl.session.state;
  const hp = (u: Unit) => hpText(s, u, v.ctrl.session.viewerTeam());
  const label = `${t('info.cargo')}: ${units.map((u) => `${unitName(u.type)}, ${t('info.hp')} ${hp(u)}`).join('; ')}`;
  const items = units.map((u) => `<span class="gm-stat"><img class="gm-pic" src="${v.picture(u.type, u.owner)}" alt="">${esc(hp(u))}</span>`);
  return `<span class="gm-line gm-cargo" role="img" aria-label="${esc(label)}">${items.join('')}</span>`;
}

/**
 * The terrain (name, defence stars, capture points) and the unit seen on it (picture, name, HP,
 * fuel, ammunition) with the units it carries. A tap opens the tile's info sheet. Empty between turns and at the end.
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
    )}${st.ammo ? statHtml('ammo', t('info.ammo'), u.ammo) : ''}</span>${cargoHtml(v, shownCargo(s, ctrl.session.rules.base, u, ctrl.session.viewerTeam()))}</span></span>`;
  }
  return `<button class="gm-card" data-cmd="info" title="${esc(t('hud.info'))}">${html}</button>`;
}
