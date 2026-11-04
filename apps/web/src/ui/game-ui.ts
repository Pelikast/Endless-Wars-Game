import {
  attackRange,
  forecastStructureDamage,
  isProperty,
  powerCost,
  tagPartnerCost,
  shownHp,
  structureAt,
  structureCovers,
  structureStats,
  tileAt,
  unitById,
  unitStats,
  type GameState,
  type Player,
  type StructureState,
  type Unit,
} from '@awm/engine';
import { forecast, visibleUnitAt, type Tile } from '@awm/ai';
import type { Controller, Menu } from '../game/controller.js';
import { tilesInSight } from '../game/sight.js';
import { language, t } from '../i18n/index.js';
import { armyName, coName, terrainName, unitName } from '../names.js';
import type { ScreenRect } from '../render/camera.js';
import type { BoardTheme } from '../render/theme.js';
import { esc, focusNav, hex, setHtml } from './dom.js';
import { gameEndHtml, type MissionResult } from './mission-result.js';
import { objectiveLines } from './objectives.js';
import { PANEL_PLACES, pickPanelPlace, type PanelPlace } from './panel-place.js';
import { summarizeRules } from './rules-text.js';

type Modal = 'rules' | 'settings' | null;

/** Player `i` of the game; the engine keeps every index it hands out (owners, current) valid. */
function playerAt(s: GameState, i: number): Player {
  const p = s.players[i];
  if (!p) throw new RangeError(`no player ${i}`);
  return p;
}

interface GameUiHooks {
  settingsHtml(): string;
  onSettingsClick(el: HTMLElement): void;
  quit(): void;
  replay(): void;
  /** The HD-2D board is on screen: the top bar has its top view's button. */
  hd2d(): boolean;
  toggleTop(): void;
  /** Where tile (x, y) and what stands on it are on the screen. */
  tileRect(x: number, y: number): ScreenRect;
}

/**
 * Everything drawn in HTML above the board: top bar, tile card, menus,
 * damage forecast, info sheet, turn and victory screens, rules and settings.
 * Rebuilt from the controller on each change (only the parts that changed).
 */
export class GameUI {
  modal: Modal = null;
  private els: Record<'hud' | 'card' | 'scrim' | 'panel' | 'overlay' | 'modal' | 'toast', HTMLElement>;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  /** Line under the result of a ranked game (sent, checked, rank). */
  private result: string | null = null;
  private mission: MissionResult | null = null;
  private num = new Intl.NumberFormat(language());
  /** The game is over and its last fight and scenes have been shown: the victory screen shows. */
  private ended = false;
  /** Destroyed: a late result (ranked game sent) must not draw any more. */
  private closed = false;
  /** The places the open menu or forecast may take, measured when its content changes (none: it is not placed). */
  private places: { place: PanelPlace; rect: ScreenRect }[] = [];
  /** The tiles the panel must leave in sight, for a controller version. */
  private sight: { version: number; tiles: Tile[] } = { version: -1, tiles: [] };

  constructor(
    private root: HTMLElement,
    private ctrl: Controller,
    private theme: BoardTheme,
    private hooks: GameUiHooks,
  ) {
    // The scrim lies under an open menu and over the rest: a touch anywhere else closes the menu.
    root.innerHTML = `<header class="hud"></header><div class="card"></div><div class="scrim" data-cmd="cancel" hidden></div><div class="panel"></div><div class="overlay"></div><div class="modal"></div><div class="toast"></div>`;
    const [hud, card, scrim, panel, overlay, modal, toast] = [...root.children] as HTMLElement[];
    if (!hud || !card || !scrim || !panel || !overlay || !modal || !toast) throw new Error('game interface not built');
    this.els = { hud, card, scrim, panel, overlay, modal, toast };
    root.addEventListener('click', this.onClick);
  }

  destroy(): void {
    this.closed = true;
    clearTimeout(this.toastTimer);
    this.root.removeEventListener('click', this.onClick);
    this.root.innerHTML = '';
  }

  /**
   * A window, a sheet or a menu covers the board (the info sheet, the turn and end screens, the
   * rules and settings, a menu, a target's forecast); the computer's turn shows only a line.
   */
  get boardCovered(): boolean {
    return !!this.modal || this.els.overlay.childElementCount > 0 || (this.els.panel.childElementCount > 0 && this.ctrl.mode.kind !== 'ai');
  }

  /** Heights the board must keep clear. */
  insets(): { top: number; bottom: number } {
    return { top: this.els.hud.offsetHeight, bottom: this.els.card.offsetHeight };
  }

  private color(owner: number): string {
    return hex(this.theme.armyColor(playerAt(this.ctrl.session.state, owner).army));
  }

  setResult(text: string | null): void {
    this.result = text;
    this.render();
  }

  /** The rank, scores and record of the mission just won. */
  setMission(m: MissionResult | null): void {
    this.mission = m;
    this.render();
  }

  get endShown(): boolean {
    return this.ended;
  }

  /** Shows the victory screen (the game itself ended earlier, before its last fight was shown). */
  showEnd(): void {
    this.ended = true;
    this.render();
  }

  render(): void {
    if (this.closed) return;
    this.num = new Intl.NumberFormat(language());
    this.renderHud();
    this.renderCard();
    this.renderPanel();
    this.renderOverlay();
    this.renderModal();
    this.renderToast();
  }

  private renderHud(): void {
    const { session } = this.ctrl;
    const s = session.state;
    const p = playerAt(s, s.current);
    const busy = this.ctrl.mode.kind !== 'idle' && this.ctrl.mode.kind !== 'inspect' && this.ctrl.mode.kind !== 'structure';
    let power = '';
    if (p.co && session.rules.general.powers) {
      const stars = p.co.superStars || p.co.powerStars;
      const star = stars ? powerCost(s, session.rules, p.index, p.co.superStars ? 'superPower' : 'power') / stars : 0;
      const cells = [];
      for (let i = 0; i < stars; i++) {
        const fill = star ? Math.max(0, Math.min(1, (p.charge - i * star) / star)) : 0;
        const big = i >= p.co.powerStars;
        cells.push(`<i class="star${big ? ' big' : ''}" style="--f:${(fill * 100).toFixed(0)}%"></i>`);
      }
      const active = p.tagHalf
        ? t('hud.tagActive')
        : p.powerState === 'power'
          ? t('hud.powerActive')
          : p.powerState === 'superPower'
            ? t('hud.superActive')
            : '';
      const btn = (which: 'power' | 'superPower') =>
        this.ctrl.canPower(which) && !busy ? `<button class="pow" data-cmd="${which}">${esc(t(`hud.${which}`))}</button>` : '';
      power = `<span class="meter" title="${esc(t('hud.power'))}">${cells.join('')}</span>${active ? `<span class="active">${esc(active)}</span>` : ''}${btn('power')}${btn('superPower')}`;
      if (p.tag) {
        // The partner's own meter (filled to its Super CO Power cost).
        const cost = tagPartnerCost(s, session.rules, p.index);
        const fill = cost ? Math.min(1, p.tag.charge / cost) : 0;
        power += `<span class="meter tagmeter" title="${esc(t('hud.partner', { co: coName(p.tag.co.id) }))}"><i class="star big" style="--f:${(fill * 100).toFixed(0)}%"></i></span>`;
        if (this.ctrl.canTagPower() && !busy) power += `<button class="pow" data-cmd="tagPower">${esc(t('hud.tagPower'))}</button>`;
      }
    }
    const co = (p.co ? coName(p.co.id) : t('home.noCo')) + (p.tag ? ` / ${coName(p.tag.co.id)}` : '');
    setHtml(
      this.els.hud,
      `<div class="who" style="--army:${this.color(p.index)}"><b>${esc(armyName(p.army))}</b><span>${esc(co)}</span></div>
      <div class="stats"><span class="stat">${esc(t('hud.day', { n: s.day }))}</span>
      <span class="stat funds">${esc(t('hud.funds', { n: this.num.format(p.funds) }))}</span></div>
      <div class="power">${power}</div>
      <div class="grow"></div>
      <span class="fps" hidden></span>
      ${this.topViewButton()}
      <button data-cmd="menu" ${busy ? 'disabled' : ''}>${esc(t('hud.menu'))}</button>
      <button class="primary" data-cmd="endTurn" ${busy ? 'disabled' : ''}>${esc(t('hud.endTurn'))}</button>`,
    );
  }

  /** The HD-2D board's top view button (to the top view and back); none on the classic board. */
  private topViewButton(): string {
    const name = esc(t('hud.topView'));
    return this.hooks.hd2d() ? `<button class="top-view" data-cmd="topView" aria-label="${name}" title="${name} (T)"><span class="label">${name}</span><i class="icon"></i></button>` : '';
  }

  /** FPS counter (updated every half second by the frame loop). */
  setFps(fps: number | null): void {
    const el = this.els.hud.querySelector<HTMLElement>('.fps');
    if (!el) return;
    el.hidden = fps === null;
    if (fps !== null) el.textContent = t('hud.fps', { n: Math.round(fps) });
  }

  /** Small card with the terrain and unit under the cursor. */
  private renderCard(): void {
    const ctrl = this.ctrl;
    const s = ctrl.session.state;
    if (ctrl.mode.kind === 'turnStart' || ctrl.mode.kind === 'gameOver') {
      setHtml(this.els.card, '');
      return;
    }
    const [x, y] = ctrl.cursor;
    const tile = tileAt(s, x, y);
    const stars = ctrl.session.rules.terrains[tile.terrain]?.defenseStars ?? 0;
    const u = visibleUnitAt(s, ctrl.session.view(), x, y);
    let html = `<div class="tile"><b>${esc(terrainName(tile.terrain))}</b><span class="stars">${'★'.repeat(stars) || '☆'}</span>`;
    if (isProperty(tile.terrain)) html += `<span>⚑ ${tile.capturePoints}</span>`;
    html += '</div>';
    if (u) {
      const st = unitStats(ctrl.session.rules, u.type);
      html += `<div class="unit" style="--army:${this.color(u.owner)}"><b>${esc(unitName(u.type))}</b><span>♥ ${shownHp(u.hp)}</span><span>⛽ ${u.fuel}</span>${st.ammo ? `<span>✦ ${u.ammo}</span>` : ''}</div>`;
    }
    setHtml(this.els.card, html);
  }

  private menuLabel(menu: Menu, id: string): string {
    const s = this.ctrl.session.state;
    switch (menu.kind) {
      case 'actions': {
        const p = this.ctrl.mode.kind === 'menu' ? this.ctrl.mode.pending : undefined;
        const u = p && unitById(s, p.unit);
        if (u?.type === 'stealth' && id === 'dive') return t('actions.hide');
        if (u?.type === 'stealth' && id === 'surface') return t('actions.appear');
        return t(`actions.${id}`);
      }
      case 'unloadMore':
        return t(`actions.${id}`);
      case 'unloadPick': {
        const c = unitById(s, Number(id));
        return c ? `${unitName(c.type)} ♥${shownHp(c.hp)}` : id;
      }
      case 'build':
        return unitName(id);
      case 'main':
        return t(`menu.${id}`);
    }
  }

  private renderPanel(): void {
    const ctrl = this.ctrl;
    const m = ctrl.mode;
    this.els.scrim.hidden = m.kind !== 'menu';
    if (m.kind === 'menu') {
      const menu = m.menu;
      const title = menu.kind === 'build' ? t('menu.buy') : menu.kind === 'unloadPick' ? t('menu.unloadWhich') : menu.kind === 'main' ? t('menu.title') : '';
      const items = menu.items
        .map(
          (it, i) =>
            `<button class="item${i === menu.index ? ' focus' : ''}" data-cmd="choose" data-id="${esc(it.id)}" ${it.enabled ? '' : 'disabled'}>
              <span>${esc(this.menuLabel(menu, it.id))}${it.note ? `<small class="note">${esc(t(it.note))}</small>` : ''}</span>${it.cost !== undefined ? `<span class="cost">${esc(this.num.format(it.cost))}</span>` : ''}</button>`,
        )
        .join('');
      this.setPanel(
        `<div class="menu ${menu.kind}" role="menu">${title ? `<h2>${esc(title)}</h2>` : ''}<div class="items">${items}</div>
        ${menu.items.some((it) => it.id === 'cancel') ? '' : `<button class="item cancel" data-cmd="cancel">${esc(t('menu.cancel'))}</button>`}</div>`,
      );
      return;
    }
    if (m.kind === 'target') {
      const hint = { attack: 'hints.pickTarget', drop: 'hints.pickDrop', repair: 'hints.pickRepair', launch: 'hints.pickLaunch' }[m.purpose];
      let body = `<p class="hint">${esc(t(hint))}</p>`;
      const onTarget = m.tiles.some(([x, y]) => x === ctrl.cursor[0] && y === ctrl.cursor[1]);
      if (m.purpose === 'attack' && onTarget) body += this.forecastHtml(m.pending.unit, m.pending.x, m.pending.y);
      const confirm = onTarget && (m.purpose === 'attack' || m.purpose === 'launch');
      body += `<div class="row">${confirm ? `<button class="primary" data-cmd="confirm">${esc(t(m.purpose === 'attack' ? 'forecast.fire' : 'actions.launch'))}</button>` : ''}
        <button data-cmd="cancel">${esc(t('menu.cancel'))}</button></div>`;
      this.setPanel(`<div class="menu target">${body}</div>`);
      return;
    }
    // The computer's turn: one line in the bottom right corner, under the HD-2D camera's orb.
    this.setPanel(m.kind === 'ai' ? `<div class="menu ai"><p class="hint">${esc(t('hud.aiTurn'))}</p></div>` : '', m.kind === 'ai' ? 'corner' : null);
  }

  /**
   * Fills the panel. A menu or a forecast (`fixed` null with content) stands where it hides
   * neither the unit about to act nor what it can pick (`placePanel`); its places are measured
   * again when its content changes.
   */
  private setPanel(html: string, fixed: 'corner' | null = null): void {
    const panel = this.els.panel;
    if (!setHtml(panel, html)) return;
    this.places = [];
    if (fixed || !html) {
      if (fixed) panel.dataset.place = fixed;
      else delete panel.dataset.place;
      return;
    }
    const current = panel.dataset.place;
    const box = this.root.getBoundingClientRect();
    this.root.style.setProperty('--hud-height', `${this.els.hud.offsetHeight}px`);
    for (const place of PANEL_PLACES) {
      panel.dataset.place = place;
      const r = panel.getBoundingClientRect();
      this.places.push({ place, rect: { left: r.left - box.left, top: r.top - box.top, right: r.right - box.left, bottom: r.bottom - box.top } });
    }
    panel.dataset.place = PANEL_PLACES.find((p) => p === current) ?? PANEL_PLACES[0];
    this.placePanel();
  }

  /** Moves the open menu or forecast off the tiles it must leave in sight (called each frame: the view moves under it). */
  placePanel(): void {
    if (!this.places.length) return;
    if (this.sight.version !== this.ctrl.version) this.sight = { version: this.ctrl.version, tiles: tilesInSight(this.ctrl) };
    const panel = this.els.panel;
    const current = PANEL_PLACES.find((p) => p === panel.dataset.place) ?? null;
    const place = pickPanelPlace(this.places, this.sight.tiles.map(([x, y]) => this.hooks.tileRect(x, y)), current);
    if (place !== current) panel.dataset.place = place;
  }

  private forecastHtml(unitId: number, x: number, y: number): string {
    const s = this.ctrl.session.state;
    const u = unitById(s, unitId);
    if (!u) return '';
    const target = visibleUnitAt(s, this.ctrl.session.view(), this.ctrl.cursor[0], this.ctrl.cursor[1], u.id);
    const st = target ? undefined : structureAt(s, this.ctrl.cursor[0], this.ctrl.cursor[1]);
    if (st) {
      const dmg = forecastStructureDamage(s, this.ctrl.session.rules, { ...u, x, y }, st);
      return `<div class="forecast"><h3>${esc(t('forecast.title'))}</h3><div class="sides">
        <div class="side" style="--army:${this.color(u.owner)}"><b>${esc(unitName(u.type))}</b><span>♥ ${shownHp(u.hp)}</span><small>${esc(t('forecast.counter'))}</small><strong>${esc(t('forecast.none'))}</strong></div>
        <span class="vs">⚔</span>
        <div class="side" style="--army:${st.owner !== null ? this.color(st.owner) : '#8a5a3a'}"><b>${esc(t(`structures.${st.type}`))}</b><span>♥ ${shownHp(st.hp)}</span><small>${esc(t('forecast.damage'))}</small><strong>${esc(`${shownHp(dmg)} ${t('structures.hpUnit')}`)}</strong></div></div></div>`;
    }
    if (!target) return '';
    const f = forecast(s, this.ctrl.session.rules, u, x, y, target);
    if (!f) return '';
    const side = (unit: Unit, pct: string, label: string) =>
      `<div class="side" style="--army:${this.color(unit.owner)}"><b>${esc(unitName(unit.type))}</b><span>♥ ${shownHp(unit.hp)}</span><small>${esc(label)}</small><strong>${esc(pct)}</strong></div>`;
    return `<div class="forecast"><h3>${esc(t('forecast.title'))}</h3><div class="sides">
      ${side(u, f.counter === null ? t('forecast.none') : `${f.counter} %`, t('forecast.counter'))}
      <span class="vs">⚔</span>
      ${side(target, `${f.damage} %`, t('forecast.damage'))}</div></div>`;
  }

  private structureHtml(s: GameState, st: StructureState): string {
    const stats = structureStats(this.ctrl.session.rules, st.type);
    const row = (k: string, v: string | number) => `<tr><th>${esc(t(`structures.${k}`))}</th><td>${esc(v)}</td></tr>`;
    const owner = st.owner !== null ? armyName(playerAt(s, st.owner).army) : t('info.neutral');
    let body = row('owner', owner);
    if (st.destroyed) body += row('state', t('structures.destroyed'));
    else {
      if (st.maxHp) body += row('hp', `${shownHp(st.hp)} / ${shownHp(st.maxHp)}`);
      else body += row('hp', t('structures.indestructible'));
      if (stats.damage) {
        // Owner turns left before it fires (it counts down at the start of each).
        const left = st.countdown <= 0 ? st.interval : st.countdown;
        body += row('damage', `${shownHp(stats.damage)} ${t('structures.hpUnit')}`);
        body += row('nextShot', left <= 1 ? t('structures.nextTurn') : t('structures.inTurns', { n: left }));
        body += row('firesOn', st.type === 'volcano' ? armyName(playerAt(s, 0).army) : owner);
      }
      if (stats.heal) body += row('heal', `+${stats.heal} ${t('structures.hpUnit')} (${t('structures.radius', { n: stats.healRange ?? 0 })})`);
    }
    return `<section><h2>${esc(t(`structures.${st.type}`))}</h2><p class="sub">${esc(t(`structures.about.${st.type}`))}</p><table>${body}</table></section>`;
  }

  private renderOverlay(): void {
    const ctrl = this.ctrl;
    const s = ctrl.session.state;
    const m = ctrl.mode;
    let html = '';
    if (m.kind === 'turnStart') {
      const p = playerAt(s, s.current);
      html = `<div class="screen turn" data-cmd="dismiss" style="--army:${this.color(p.index)}"><div class="box">
        <h1>${esc(t('turn.title', { day: s.day }))}</h1><p class="army">${esc(t('turn.player', { army: armyName(p.army) }))}</p>
        ${this.objectivesHtml(p.team)}
        <p class="small">${esc(t('turn.tap'))}</p></div></div>`;
    } else if (m.kind === 'gameOver' && this.ended) {
      const winner = s.players.find((p) => s.winnerTeam !== null && p.team === s.winnerTeam);
      // Against the computer, the lone human sees Victory or Defeat.
      const humans = s.players.filter((p) => !p.ai);
      const lost = winner && humans.length === 1 && humans[0]?.team !== winner.team;
      html = gameEndHtml({
        title: !winner ? t('victory.draw') : lost ? t('victory.defeat') : t('victory.title'),
        winner: winner ? t('victory.winner', { army: armyName(winner.army) }) : null,
        color: winner ? this.color(winner.index) : '#888',
        days: s.day,
        mission: lost ? null : this.mission,
        status: this.result,
      });
    } else if (ctrl.info) {
      html = this.infoHtml(ctrl.info[0], ctrl.info[1]);
    }
    if (setHtml(this.els.overlay, html) && m.kind === 'gameOver') this.els.overlay.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }

  private infoHtml(x: number, y: number): string {
    const { session } = this.ctrl;
    const s = session.state;
    const rules = session.rules;
    const tile = tileAt(s, x, y);
    const u = visibleUnitAt(s, session.view(), x, y);
    const row = (k: string, v: string | number) => `<tr><th>${esc(t(`info.${k}`))}</th><td>${esc(v)}</td></tr>`;
    let unit = '';
    if (u) {
      const st = unitStats(rules, u.type);
      const [minR, maxR] = attackRange(s, rules, u);
      const cargo = u.cargo.flatMap((id) => unitById(s, id) ?? []).map((c) => unitName(c.type));
      unit = `<section style="--army:${this.color(u.owner)}"><h2>${esc(unitName(u.type))}</h2><p class="sub">${esc(armyName(playerAt(s, u.owner).army))}</p><table>
        ${row('hp', `${shownHp(u.hp)} / 10`)}${row('fuel', `${u.fuel} / ${st.fuel}`)}${st.ammo ? row('ammo', `${u.ammo} / ${st.ammo}`) : ''}
        ${row('move', `${st.move} (${t(`moveTypes.${st.moveType}`)})`)}${row('vision', st.vision)}
        ${st.maxRange ? row('range', minR === maxR ? `${maxR}` : `${minR}–${maxR}`) : ''}${row('cost', this.num.format(st.cost))}
        ${row('from', t(`games.${rules.units[u.type]?.from}`))}${cargo.length ? row('cargo', cargo.join(', ')) : ''}</table></section>`;
    }
    const st = s.structures.find((o) => structureCovers(o, x, y));
    if (st) unit += this.structureHtml(s, st);
    const stars = rules.terrains[tile.terrain]?.defenseStars ?? 0;
    const owner = tile.owner !== null ? armyName(playerAt(s, tile.owner).army) : t('info.neutral');
    const terrain = `<section><h2>${esc(terrainName(tile.terrain))}</h2><table>${row('defense', '★'.repeat(stars) || '0')}
      ${isProperty(tile.terrain) ? row('owner', owner) + row('capture', `${tile.capturePoints} / ${rules.general.capturePoints}`) : ''}</table></section>`;
    return `<div class="screen info" data-cmd="closeInfo"><div class="box sheet">${unit}${terrain}
      <button data-cmd="closeInfo">${esc(t('info.close'))}</button></div></div>`;
  }

  private renderModal(): void {
    let html = '';
    if (this.modal === 'rules') {
      const s = this.ctrl.session.state;
      const viewer = s.players.find((p) => !p.ai) ?? playerAt(s, 0);
      html = this.objectivesHtml(viewer.team, true) + rulesHtml(this.ctrl.session.rules, this.ctrl.session.exactRules);
    }
    else if (this.modal === 'settings') html = this.hooks.settingsHtml();
    if (html) html = `<div class="screen" data-cmd="closeModal"><div class="box sheet">${html}</div></div>`;
    // The button that had the focus keeps it when the sheet is drawn again (a setting changed).
    const buttons = () => [...this.els.modal.querySelectorAll<HTMLElement>('button')];
    const at = buttons().indexOf(document.activeElement as HTMLElement);
    if (setHtml(this.els.modal, html) && html) (buttons()[Math.max(0, at)] ?? buttons()[0])?.focus({ preventScroll: true });
  }

  /** The mission's objectives for `team` (nothing on a map without any, unless `always`). */
  private objectivesHtml(team: number, always = false): string {
    const map = this.ctrl.session.setup.map;
    if (!always && !map.objectives?.length && !map.events?.length && !map.captureLimit) return '';
    const items = objectiveLines(map, team).map((l) => `<li>${esc(l)}</li>`).join('');
    return `<section class="objectives"><h2>${esc(t('objectives.title'))}</h2><ul>${items}</ul></section>`;
  }

  private renderToast(): void {
    const key = this.ctrl.toast;
    if (!key) return;
    this.ctrl.toast = null;
    const s = this.ctrl.session.state;
    const who = playerAt(s, this.ctrl.toastPlayer ?? s.current);
    this.ctrl.toastPlayer = null;
    this.notice(t(key, { day: s.day, army: armyName(who.army) }));
  }

  /** Shows a line briefly over the board (an event, a game that could not start again). */
  notice(text: string): void {
    this.els.toast.textContent = text;
    this.els.toast.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.els.toast.classList.remove('show'), 1600);
  }

  /** Keys for the screens above the board; true when used. */
  modalKey(key: string): boolean {
    if (this.modal) {
      return focusNav(this.els.modal, key, () => this.closeModal()) || true;
    }
    if (this.ctrl.mode.kind === 'gameOver') return focusNav(this.els.overlay, key) || true;
    return false;
  }

  openModal(m: Modal): void {
    this.modal = m;
    this.render();
  }

  closeModal(): void {
    this.modal = null;
    this.render();
  }

  private onClick = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]');
    if (!el || !this.root.contains(el)) return;
    // A click on a sheet's backdrop closes it; clicks inside the box don't.
    if ((el.dataset.cmd === 'closeModal' || el.dataset.cmd === 'closeInfo') && el.classList.contains('screen') && e.target !== el) return;
    const ctrl = this.ctrl;
    switch (el.dataset.cmd) {
      case 'menu':
        ctrl.openMainMenu();
        break;
      case 'endTurn':
        ctrl.endTurn();
        break;
      case 'topView':
        this.hooks.toggleTop();
        break;
      case 'power':
      case 'superPower':
        ctrl.activatePower(el.dataset.cmd);
        break;
      case 'tagPower':
        ctrl.activateTagPower();
        break;
      case 'choose':
        ctrl.choose(el.dataset.id ?? '');
        break;
      case 'cancel':
        ctrl.cancel();
        break;
      case 'confirm':
        ctrl.tap(ctrl.cursor[0], ctrl.cursor[1]);
        break;
      case 'dismiss':
        ctrl.tap(ctrl.cursor[0], ctrl.cursor[1]);
        break;
      case 'closeInfo':
        ctrl.cancel();
        break;
      case 'closeModal':
        this.closeModal();
        break;
      case 'replay':
        this.hooks.replay();
        break;
      case 'quit':
        this.hooks.quit();
        break;
      default:
        if (this.modal === 'settings') {
          this.hooks.onSettingsClick(el);
          this.render();
        }
    }
  };
}

/** The "rules of this map" sheet (also used from the title screen). */
export function rulesHtml(rules: Parameters<typeof summarizeRules>[0], exact: Parameters<typeof summarizeRules>[1]): string {
  return `${rulesBodyHtml(rules, exact)}<button data-cmd="closeModal">${esc(t('rules.close'))}</button>`;
}

/** The rules of a map without the close button (the setup window has its own). */
export function rulesBodyHtml(rules: Parameters<typeof summarizeRules>[0], exact: Parameters<typeof summarizeRules>[1]): string {
  const sum = summarizeRules(rules, exact);
  const badge = sum.custom ? `<span class="badge custom">${esc(t('home.customBadge'))}</span>` : `<span class="badge">${esc(t('home.exactRules'))}</span>`;
  let html = `<h2>${esc(t('rules.title'))} ${badge}</h2><p>${esc(t(sum.custom ? 'rules.custom' : 'rules.exact', { game: sum.game }))}</p>`;
  for (const sec of sum.sections) html += `<h3>${esc(sec.title)}</h3><ul>${sec.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`;
  if (sum.origins.length) html += `<h3>${esc(t('rules.units'))}</h3><ul>${sum.origins.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`;
  return html;
}
