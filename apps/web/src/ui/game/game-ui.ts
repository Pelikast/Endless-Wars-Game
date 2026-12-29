import type { UnitTypeId } from '@awm/engine';
import type { Controller } from '../../game/controller.js';
import { tilesInSight } from '../../game/sight.js';
import { language, t } from '../../i18n/index.js';
import { armyName } from '../../names.js';
import type { ScreenRect } from '../../render/camera.js';
import type { BoardTheme } from '../../render/theme.js';
import { visibleUnitAt, type Tile } from '@awm/ai';
import { focusNav, hex, setHtml, Toast } from '../dom.js';
import { isOnlineBattle } from '../../game/online-battle.js';
import { gameEndHtml, type MissionResult } from '../mission-result.js';
import { PANEL_PLACES, pickPanelPlace, sheetHeight, type PanelPlace } from '../panel-place.js';
import { hudHtml } from './hud.js';
import { gameIconStyle } from './icons.js';
import { aiTurnHtml, menuHtml, targetHtml, theirTurnHtml } from './menus.js';
import { keepInView } from '../widgets/list.js';
import { rulesSheetHtml } from './rules-sheet.js';
import { OptionsSheet, type SheetTab } from './options-sheet.js';
import { ReferenceSheets, windowKey } from './reference-sheets.js';
import { infoHtml, objectivesHtml, turnHtml, viewerTeam } from './sheets.js';
import { gameScale, gameStyle } from './scale.js';
import { tileCardHtml } from './tile-card.js';
import { playerAt, type GameView } from './view.js';

type Modal = 'rules' | 'settings' | 'damage' | 'cos' | null;

interface GameUiHooks {
  /** The settings window on that tab (`optionsSheetHtml`). */
  settingsHtml(tab: SheetTab): string;
  onSettingsClick(el: HTMLElement): void;
  quit(): void;
  /** Play again on the result screen; absent, it is not offered (an online battle). */
  replay?(): void;
  /** Starts the next mission of the series (offered by `setNext`). */
  next(): void;
  /** The HD-2D board is on screen: the top bar has its top view's button. */
  hd2d(): boolean;
  toggleTop(): void;
  /** The end window's invitation: leaves the game for the sign-in window. */
  signIn(): void;
  /** "Do not ask again" on that invitation. */
  dismissInvite(): void;
  /** Where tile (x, y) and what stands on it are on the screen. */
  tileRect(x: number, y: number): ScreenRect;
  /** A unit's picture drawn by the board's theme (data URL). */
  unitPicture(type: UnitTypeId, army: string): string;
  /** A CO's face ("aw2:andy") from the kits read on this device; null without one. */
  coPortrait(face: string): string | null;
}

/**
 * Everything drawn in HTML above the board, in the console style of the menus: top plate, tile
 * card, menus, damage forecast, info sheet, turn and end screens, rules and settings. Rebuilt from
 * the controller on each change (only the parts that changed).
 */
export class GameUI {
  modal: Modal = null;
  private els: Record<'gm' | 'hud' | 'card' | 'scrim' | 'panel' | 'overlay' | 'modal' | 'toast', HTMLElement>;
  private readonly toast: Toast;
  /** Line under the result of a ranked game (sent, checked, rank). */
  private result: string | null = null;
  /** The challenge of the day played, by its name (the end window). */
  challenge: string | null = null;
  private mission: MissionResult | null = null;
  private hasNext = false;
  private invite: number | null = null;
  /** The mission's clocks, on the top plate (`setClock`); null without one. */
  private clock: string | null = null;
  /** The game is over and its last fight and scenes have been shown: the victory screen shows. */
  private ended = false;
  /** Destroyed: a late result (ranked game sent) must not draw any more. */
  private closed = false;
  /** The places the open menu or forecast may take, measured when its content changes (none: it is not placed). */
  private places: { place: PanelPlace; rect: ScreenRect }[] = [];
  /** The height the open menu or forecast takes at the bottom when it has that place only (a phone held upright), else 0. */
  sheetHeight = 0;
  /** The tiles the panel must leave in sight, for a controller version. */
  private sight: { version: number; tiles: Tile[] } = { version: -1, tiles: [] };
  private readonly view: GameView;
  private readonly options = new OptionsSheet();
  private readonly reference: ReferenceSheets;
  /** The press under way began on the interface (not on the board under it). */
  private pressedHere = false;

  constructor(
    private root: HTMLElement,
    private ctrl: Controller,
    private theme: BoardTheme,
    private hooks: GameUiHooks,
  ) {
    // The scrim lies under an open menu and over the rest: a touch anywhere else closes the menu.
    root.innerHTML = `<div class="gm" style="${gameStyle()};${gameIconStyle()}"><header class="gm-hud"></header><div class="gm-cardbox"></div><div class="scrim" data-cmd="cancel" hidden></div><div class="panel"></div><div class="overlay"></div><div class="modal"></div><div class="gm-toast" role="status"></div></div>`;
    const gm = root.firstElementChild as HTMLElement | null;
    const [hud, card, scrim, panel, overlay, modal, toast] = gm ? ([...gm.children] as HTMLElement[]) : [];
    if (!gm || !hud || !card || !scrim || !panel || !overlay || !modal || !toast) throw new Error('game interface not built');
    this.els = { gm, hud, card, scrim, panel, overlay, modal, toast };
    this.toast = new Toast(toast, 1600);
    const color = (owner: number) => hex(this.theme.armyColor(playerAt(this.ctrl.session.state, owner).army));
    this.view = {
      ctrl,
      color,
      num: new Intl.NumberFormat(language()),
      picture: (type, owner) => this.hooks.unitPicture(type, playerAt(this.ctrl.session.state, owner).army),
    };
    this.reference = new ReferenceSheets(this.view, (face) => this.hooks.coPortrait(face));
    root.addEventListener('click', this.onClick);
    document.addEventListener('pointerdown', this.onPress, true);
  }

  destroy(): void {
    this.closed = true;
    this.toast.stop();
    this.root.removeEventListener('click', this.onClick);
    document.removeEventListener('pointerdown', this.onPress, true);
    this.root.innerHTML = '';
  }

  /**
   * A window, a sheet or a menu covers the board (the info sheet, the turn and end screens, the
   * rules and settings, a menu, a target's forecast); the computer's turn shows only a line.
   */
  get boardCovered(): boolean {
    return !!this.modal || this.els.overlay.childElementCount > 0 || (this.els.panel.childElementCount > 0 && this.ctrl.mode.kind !== 'ai');
  }

  /** Heights the board must keep clear: the top plate and the tile card, with the safe areas they cover. */
  insets(): { top: number; bottom: number } {
    return { top: this.els.hud.offsetHeight, bottom: this.els.card.offsetHeight };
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

  /** Whether the result screen offers the next mission of the series. */
  setNext(on: boolean): void {
    this.hasNext = on;
    this.render();
  }

  /** The invitation to sign in on the result screen (`GameEnd.invite`). */
  setInvite(waiting: number | null): void {
    this.invite = waiting;
    this.render();
  }

  get endShown(): boolean {
    return this.ended;
  }

  /** Shows the victory screen (the game itself ended earlier, before its last fight and scenes were shown). */
  showEnd(): void {
    this.ended = true;
    this.render();
  }

  render(): void {
    if (this.closed) return;
    const scale = String(gameScale());
    if (this.els.gm.style.getPropertyValue('--s') !== scale) this.els.gm.style.setProperty('--s', scale);
    this.view.num = new Intl.NumberFormat(language());
    setHtml(this.els.hud, hudHtml(this.view, this.hooks.hd2d(), this.clock));
    setHtml(this.els.card, tileCardHtml(this.view));
    this.renderPanel();
    this.renderOverlay();
    this.renderModal();
    this.renderToast();
  }

  /** The mission's clocks on the top plate (`MissionClock`), written in place once shown: the plate keeps its focus. */
  setClock(text: string | null): void {
    this.clock = text;
    const el = this.els.hud.querySelector<HTMLElement>('.gm-clock');
    if (el && text !== null) el.textContent = text;
    else if (el || text !== null) this.render();
  }

  /** FPS counter (updated every half second by the frame loop). */
  setFps(fps: number | null): void {
    const el = this.els.hud.querySelector<HTMLElement>('.fps');
    if (!el) return;
    el.hidden = fps === null;
    if (fps !== null) el.textContent = t('hud.fps', { n: Math.round(fps) });
  }

  private renderPanel(): void {
    const m = this.ctrl.mode;
    this.els.scrim.hidden = m.kind !== 'menu';
    if (m.kind === 'menu') this.setPanel(menuHtml(this.view, m.menu));
    else if (m.kind === 'target') this.setPanel(targetHtml(this.view, m));
    // The computer's turn: one line in the bottom right corner, under the HD-2D camera's orb.
    else if (m.kind === 'remote') this.setPanel(theirTurnHtml(this.view), 'corner');
    else this.setPanel(m.kind === 'ai' ? aiTurnHtml() : '', m.kind === 'ai' ? 'corner' : null);
  }

  /**
   * Fills the panel. A menu or a forecast (`fixed` null with content) stands where it hides
   * neither the unit about to act nor what it can pick (`placePanel`); its places are measured
   * again when its content changes.
   */
  private setPanel(html: string, fixed: 'corner' | null = null): void {
    const panel = this.els.panel;
    // The list is drawn again at each cursor move: its scroll position is carried over, then the focused entry revealed.
    const scrolled = panel.querySelector<HTMLElement>('.items')?.scrollTop ?? 0;
    if (!setHtml(panel, html)) return;
    this.places = [];
    this.sheetHeight = 0;
    if (fixed || !html) {
      if (fixed) panel.dataset.place = fixed;
      else delete panel.dataset.place;
      return;
    }
    const current = panel.dataset.place;
    const box = this.els.gm.getBoundingClientRect();
    this.els.gm.style.setProperty('--hud-height', `${this.els.hud.offsetHeight}px`);
    this.els.gm.style.setProperty('--card-height', `${this.els.card.offsetHeight}px`);
    for (const place of PANEL_PLACES) {
      panel.dataset.place = place;
      const r = panel.getBoundingClientRect();
      this.places.push({ place, rect: { left: r.left - box.left, top: r.top - box.top, right: r.right - box.left, bottom: r.bottom - box.top } });
    }
    panel.dataset.place = PANEL_PLACES.find((p) => p === current) ?? PANEL_PLACES[0];
    this.sheetHeight = sheetHeight(this.places, box.height);
    this.placePanel();
    this.revealFocus(scrolled);
  }

  /** Keeps the focused entry of a long menu (a base's production list) in view; measured once the panel is placed and shown. */
  private revealFocus(scrolled: number): void {
    const box = this.els.panel.querySelector<HTMLElement>('.items');
    const el = box?.querySelector<HTMLElement>('.focus');
    if (!box || !el) return;
    box.scrollTop = scrolled;
    keepInView(box, el);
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

  private renderOverlay(): void {
    const ctrl = this.ctrl;
    const s = ctrl.session.state;
    const m = ctrl.mode;
    let html = '';
    if (m.kind === 'turnStart') html = turnHtml(this.view);
    else if (m.kind === 'gameOver' && this.ended) {
      const winner = s.players.find((p) => s.winnerTeam !== null && p.team === s.winnerTeam);
      // Against the computer the lone human, in an online battle the seat, sees Victory or Defeat.
      const humans = s.players.filter((p) => !p.ai);
      const team = isOnlineBattle(ctrl.session) ? ctrl.session.viewerTeam() : humans.length === 1 ? humans[0]?.team : undefined;
      const lost = winner && team !== undefined && team !== winner.team;
      html = gameEndHtml({
        title: !winner ? t('victory.draw') : lost ? t('victory.defeat') : t('victory.title'),
        winner: winner ? t('victory.winner', { army: armyName(winner.army) }) : null,
        color: winner ? this.view.color(winner.index) : '#888',
        days: s.day,
        challenge: this.challenge,
        mission: lost ? null : this.mission,
        status: this.result,
        lost: !!lost,
        next: !lost && this.hasNext,
        again: !!this.hooks.replay,
        invite: this.invite,
      });
    } else if (ctrl.info) html = infoHtml(this.view, ctrl.info[0], ctrl.info[1]);
    // A window just drawn takes the focus, so that A / Enter and B answer it.
    const first = m.kind === 'gameOver' ? '.ew-endbtns button' : ctrl.info ? '.gm-sheet .gm-cmd.primary' : null;
    if (setHtml(this.els.overlay, html) && first) this.els.overlay.querySelector<HTMLElement>(first)?.focus({ preventScroll: true });
  }

  private renderModal(): void {
    const { session } = this.ctrl;
    if (this.modal === 'settings') {
      this.options.draw(this.els.modal, this.hooks.settingsHtml(this.options.tab));
      return;
    }
    if (this.modal === 'damage' || this.modal === 'cos') {
      this.reference.draw(this.els.modal, this.modal);
      return;
    }
    const html = this.modal === 'rules' ? rulesSheetHtml(objectivesHtml(this.view, viewerTeam(session.state), true), session.rules, session.exactRules, session.state) : '';
    if (setHtml(this.els.modal, html)) this.els.modal.querySelector('button')?.focus({ preventScroll: true });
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
    this.toast.show(text);
  }

  /** Keys for the screens above the board; true when used. */
  modalKey(key: string): boolean {
    if (this.modal) {
      const close = () => this.closeModal();
      if (this.modal === 'settings') this.options.key(this.els.modal, key, { redraw: () => this.render(), close });
      else if (this.modal === 'rules') focusNav(this.els.modal, key, close);
      else windowKey(this.els.modal, key, close, this.modal === 'cos' ? (dir) => this.stepCo(dir) : undefined);
      return true;
    }
    // Only a sheet on screen takes the keys: the turn and end screens stand in its place.
    if (this.els.overlay.querySelector('.gm-screen.info')) return windowKey(this.els.overlay, key, () => this.ctrl.cancel());
    if (this.ctrl.mode.kind === 'gameOver') return focusNav(this.els.overlay, key) || true;
    return false;
  }

  private stepCo(dir: number): void {
    this.reference.step(dir);
    this.render();
  }

  /** The damage page of the unit on the info sheet, over it. */
  private openDamage(): void {
    const at = this.ctrl.info;
    const u = at && visibleUnitAt(this.ctrl.session.state, this.ctrl.session.view(), at[0], at[1]);
    if (!u) return;
    this.reference.openDamage(u.type, u.owner);
    this.openModal('damage');
  }

  openModal(m: Modal): void {
    if (m === 'settings') this.options.open();
    if (m === 'cos') this.reference.openCos();
    this.modal = m;
    this.render();
  }

  closeModal(): void {
    const damage = this.modal === 'damage';
    this.modal = null;
    this.render();
    // Back on the info sheet, the focus returns to the button that opened the page.
    if (damage) this.els.overlay.querySelector<HTMLElement>('[data-cmd="damage"]')?.focus({ preventScroll: true });
  }

  private onPress = (e: PointerEvent) => {
    this.pressedHere = e.target instanceof Node && this.root.contains(e.target);
  };

  private onClick = (e: MouseEvent) => {
    // A tap on the board opens a menu or a screen when the finger lifts; touch browsers then send
    // the click of that same tap to whatever now lies under the finger (the scrim, an entry), which
    // closed the menu at once. Only a press that began on the interface counts (`detail` 0: keyboard).
    if (e.detail !== 0 && !this.pressedHere) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]');
    if (!el || !this.root.contains(el)) return;
    // A click on a sheet's backdrop closes it; clicks inside the window don't.
    if ((el.dataset.cmd === 'closeModal' || el.dataset.cmd === 'closeInfo') && el.classList.contains('gm-screen') && e.target !== el) return;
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
      case 'dismiss':
        ctrl.tap(ctrl.cursor[0], ctrl.cursor[1]);
        break;
      case 'info':
        ctrl.showInfo(ctrl.cursor[0], ctrl.cursor[1]);
        break;
      case 'rules':
        // From the info sheet: the rules take its place.
        ctrl.cancel();
        this.openModal('rules');
        break;
      case 'closeInfo':
        ctrl.cancel();
        break;
      case 'closeModal':
        this.closeModal();
        break;
      case 'tab':
        this.options.select(el.dataset.id ?? '');
        this.render();
        break;
      case 'replay':
        this.hooks.replay?.();
        break;
      case 'next':
        this.hooks.next();
        break;
      case 'quit':
        this.hooks.quit();
        break;
      case 'inviteSignIn':
        this.hooks.signIn();
        break;
      case 'inviteDismiss':
        this.hooks.dismissInvite();
        this.setInvite(null);
        break;
      default:
        if (this.modal === 'settings') {
          this.hooks.onSettingsClick(el);
          this.render();
        } else this.onReferenceClick(el);
    }
  };

  /** The buttons of the damage page and of the COs' window (`ReferenceSheets`). */
  private onReferenceClick(el: HTMLElement): void {
    switch (el.dataset.cmd) {
      case 'damage':
        this.openDamage();
        break;
      case 'coStep':
        this.stepCo(Number(el.dataset.id));
        break;
      case 'closeAll':
        this.ctrl.cancel();
        this.closeModal();
    }
  }
}
