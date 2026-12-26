/** The windows of a player's orders: the action, unload, build and game menus, the target hint, the computer's line. */
import { shownHp, unitById, type UnitTypeId } from '@awm/engine';
import { DeviceSession } from '../../game/device-session.js';
import type { Menu, MenuItem, Mode } from '../../game/modes.js';
import { mainMenuTitle } from '../../game/main-menu.js';
import { t } from '../../i18n/index.js';
import { armyName, unitName } from '../../names.js';
import { esc } from '../dom.js';
import { forecastHtml } from './forecast.js';
import { playerAt, type GameView } from './view.js';

/** What an entry of `menu` reads. */
function menuLabel(v: GameView, menu: Menu, { id, cargo }: MenuItem): string {
  const s = v.ctrl.session.state;
  switch (menu.kind) {
    case 'actions':
    case 'unload': {
      const c = cargo === undefined ? undefined : unitById(s, cargo);
      if (c) return `${t('actions.unloadUnit', { unit: unitName(c.type) })} ♥${shownHp(c.hp)}`;
      const p = v.ctrl.mode.kind === 'menu' ? v.ctrl.mode.pending : undefined;
      const u = p && unitById(s, p.unit);
      if (u?.type === 'stealth' && id === 'dive') return t('actions.hide');
      if (u?.type === 'stealth' && id === 'surface') return t('actions.appear');
      return t(`actions.${id}`);
    }
    case 'build':
      return unitName(id);
    case 'main':
      return t(`menu.${id}`);
  }
}

/** The menu's title: none over a unit's actions. */
function menuTitle(menu: Menu): string {
  switch (menu.kind) {
    case 'build':
      return t('menu.buy');
    case 'main':
      return t(mainMenuTitle(menu.items));
    default:
      return '';
  }
}

/** The unit an entry shows: the one it builds, or the carried one it drops. */
function pictured(v: GameView, menu: Menu, it: MenuItem): UnitTypeId | undefined {
  // A build menu's entries are unit types (`Controller.choose` reads them so).
  if (menu.kind === 'build') return it.id as UnitTypeId;
  return it.cargo === undefined ? undefined : unitById(v.ctrl.session.state, it.cargo)?.type;
}

/** An entry: a unit's picture (to build, to drop), its label and help line, its price. */
function itemHtml(v: GameView, menu: Menu, it: MenuItem, focus: boolean): string {
  const s = v.ctrl.session.state;
  const type = pictured(v, menu, it);
  const pic = type ? `<img class="gm-pic" src="${v.picture(type, s.current)}" alt="">` : '';
  const note = it.note ? `<small class="gm-note">${esc(t(it.note))}</small>` : '';
  const cost = it.cost !== undefined ? `<span class="gm-cost">${esc(v.num.format(it.cost))}</span>` : '';
  return `<button class="item${focus ? ' focus' : ''}${it.cargo === undefined ? '' : ' cargo'}" role="menuitem" data-cmd="choose" data-id="${esc(it.id)}"${it.enabled ? '' : ' disabled'}>${pic}<span class="gm-label">${esc(menuLabel(v, menu, it))}${note}</span>${cost}</button>`;
}

/** An open menu, with Cancel at its end unless it has its own. */
export function menuHtml(v: GameView, menu: Menu): string {
  const title = menuTitle(menu);
  const items = menu.items.map((it, i) => itemHtml(v, menu, it, i === menu.index)).join('');
  const cancel = menu.items.some((it) => it.id === 'cancel') ? '' : `<button class="item cancel" data-cmd="cancel">${esc(t('menu.cancel'))}</button>`;
  return `<div class="gm-win menu ${menu.kind}" role="menu"${title ? ` aria-label="${esc(title)}"` : ''}>${title ? `<h2 class="gm-title">${esc(title)}</h2>` : ''}<div class="items">${items}</div>${cancel}</div>`;
}

const HINTS = { attack: 'hints.pickTarget', drop: 'hints.pickDrop', repair: 'hints.pickRepair', launch: 'hints.pickLaunch' } as const;

/** Picking a target: what to pick, the damage forecast on an enemy, Fire (or Launch) and Cancel. */
export function targetHtml(v: GameView, m: Extract<Mode, { kind: 'target' }>): string {
  const [cx, cy] = v.ctrl.cursor;
  const onTarget = m.tiles.some(([x, y]) => x === cx && y === cy);
  const forecast = m.purpose === 'attack' && onTarget ? forecastHtml(v, m.pending.unit, m.pending.x, m.pending.y) : '';
  const confirm = onTarget && (m.purpose === 'attack' || m.purpose === 'launch');
  // A drop's hint names the unit being dropped.
  const cargo = m.cargo === undefined ? undefined : unitById(v.ctrl.session.state, m.cargo);
  const fire = confirm ? `<button class="gm-cmd primary" data-cmd="confirm">${esc(t(m.purpose === 'attack' ? 'forecast.fire' : 'actions.launch'))}</button>` : '';
  return `<div class="gm-win menu target"><p class="gm-hint">${esc(t(HINTS[m.purpose], cargo ? { unit: unitName(cargo.type) } : undefined))}</p>${forecast}<div class="gm-row">${fire}<button class="gm-cmd" data-cmd="cancel">${esc(t('menu.cancel'))}</button></div></div>`;
}

/** The computer's turn: one line in a corner. */
export const aiTurnHtml = () => `<div class="gm-plate menu ai" role="status"><p class="gm-hint">${esc(t('hud.aiTurn'))}</p></div>`;

/** A battle between devices whose record fails the checks here: why nothing can be played, and that resigning is left. */
function brokenHtml(seq: number): string {
  return `<div class="gm-plate menu ai broken" role="alert"><p class="gm-hint">${esc(t('match.device.broken', { n: seq }))}</p></div>`;
}

/** An online battle's other seat plays (or its steps are on their way): one line in the same corner, in its army's colour. */
export function theirTurnHtml(v: GameView): string {
  const { session } = v.ctrl;
  if (session instanceof DeviceSession && session.broken) return brokenHtml(session.broken.seq);
  const s = session.state;
  const army = armyName(playerAt(s, s.current).army);
  return `<div class="gm-plate menu ai" role="status" style="--army:${v.color(s.current)}"><p class="gm-hint">${esc(t('match.theirTurn', { army }))}</p></div>`;
}
