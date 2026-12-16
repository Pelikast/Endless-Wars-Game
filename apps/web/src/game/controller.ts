import {
  ActionError,
  canUsePower,
  canUseTagPower,
  pathTo,
  tileIndex,
  unitById,
  type Action,
  type GameEvent,
  type PowerState,
  type Then,
  type UnitTypeId,
} from '@awm/engine';
import { destinations, nextAiAction, visibleUnitAt, type ActionId, type Tile } from '@awm/ai';
import { cycledTile, homeTile, nextReadyTile, sameTile, steppedTile } from './cursor.js';
import { followed } from './focus.js';
import { menuInput, type GuideAsk } from './guide.js';
import { confirmItems, mainMenuItems } from './main-menu.js';
import { isBrowsing, type Menu, type Mode, type Pending } from './modes.js';
import { actionsMode, dropMode, droppableCargo, targetMode, unloadMode } from './orders.js';
import { refusalFallback, refusalKey } from './refusals.js';
import type { Session } from './session.js';
import { buildMode, rangeMode, structureMode } from './tile-modes.js';

/**
 * The player's side of a turn, as a state machine with no graphics: what is
 * selected, which menu is open, where the cursor is. Every input method
 * (touch, mouse, keyboard, gamepad) drives it through the same few calls:
 * tap, hover, moveCursor, confirm, cancel, cycleUnit, showRange, showInfo, choose.
 */

/** Requests the controller cannot serve itself: screens owned by the UI. */
export type UiRequest = 'rules' | 'settings' | 'quit' | 'restart';

export interface ControllerHooks {
  onAction?: (events: GameEvent[], trapped: boolean) => void;
  /** The last action was taken back (`undo`): what it set going on screen stops. */
  onUndo?: () => void;
  onRequest?: (r: UiRequest) => void;
  /** The engine refused an action (`ActionError`): the person's (a line is shown) or the computer's (it played a stand-in). */
  onError?: (message: string, computer: boolean) => void;
  /**
   * A person chose End: true holds the turn (a dialogue scene shows first), and the screen calls
   * `endTurn(true)` once it is over.
   */
  beforeEndTurn?: () => boolean;
  /** The mission's guidance (AW1 Field Training, guide.ts): false refuses a person's input on `tile`. */
  guide?: (ask: GuideAsk, tile: Tile) => boolean;
}

export class Controller {
  mode: Mode = { kind: 'turnStart' };
  cursor: Tile = [0, 0];
  /** Tile whose info sheet is open. */
  info: Tile | null = null;
  /** Message key shown briefly (hints.trapped...). */
  toast: string | null = null;
  /** Player the toast names, when not the current one (reinforcements). */
  toastPlayer: number | null = null;
  /** Set when the cursor moved by keys or gamepad: the camera should follow it. */
  follow = false;
  /** Where the computer's move the cursor follows started: the camera keeps it in view too when both fit. */
  followFrom: Tile | null = null;
  /** The game ended (a draw leaves the engine's winnerTeam at null). */
  over = false;
  /** Bumped on every change, so views can skip redundant work. */
  version = 0;
  private listeners = new Set<() => void>();

  constructor(
    readonly session: Session,
    private hooks: ControllerHooks = {},
  ) {
    this.cursor = homeTile(this.s);
    if (session.state.winnerTeam !== null) this.mode = { kind: 'gameOver' };
    else this.beginTurn();
  }

  /**
   * Start of a turn: the computer plays at once; between two humans sharing
   * the device, the "day N" screen hides the board (the game screen shows the
   * day banner otherwise).
   */
  private beginTurn(): void {
    if (this.session.isAi()) {
      this.mode = { kind: 'ai' };
    } else if (this.session.humans() > 1) {
      this.mode = { kind: 'turnStart' };
    } else {
      this.mode = { kind: 'idle' };
      this.cursor = homeTile(this.s);
      this.follow = true;
    }
  }

  /**
   * Plays the computer's next action (the screen calls this at the chosen
   * pace, with the action its worker computed; tests let it compute here).
   */
  aiStep(action?: Action): void {
    if (this.mode.kind !== 'ai') return;
    const a = action ?? nextAiAction(this.s, this.rules, this.session.aiLevel());
    if (a.type === 'endTurn') {
      this.endTurn();
      return;
    }
    const played = this.run(a) ? a : this.aiStandIn(a);
    if (!played) return;
    if ((this.mode as Mode).kind === 'idle') this.mode = { kind: 'ai' };
    this.followAi(played);
    this.changed();
  }

  /**
   * After the engine refused the computer's action (computed again from the same position, it would
   * be refused forever): its unit waits where it stands, else the turn ends (null).
   */
  private aiStandIn(refused: Action): Action | null {
    const fallback = refusalFallback(refused);
    if (fallback && this.run(fallback)) return fallback;
    this.endTurn(true);
    return null;
  }

  /** The cursor, and the camera, go where the computer just moved or built. */
  private followAi(a: Action): void {
    if (a.type === 'move' || a.type === 'build') {
      const seen = followed(this.s, this.session.view().vis, a);
      if (seen) {
        this.cursor = seen.at;
        this.followFrom = seen.from;
        this.follow = true;
      }
    }
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Interface sound effects (`ui:cursor`, `ui:confirm`...), played by the view. */
  onSound: ((use: string) => void) | null = null;
  private soundKind: Mode['kind'] = 'turnStart';

  private changed(): void {
    const kind = this.mode.kind;
    if (kind !== this.soundKind) {
      if (kind === 'selected' || kind === 'range') this.onSound?.('ui:confirm');
      else if (kind === 'menu') this.onSound?.('ui:open');
      this.soundKind = kind;
    }
    this.version++;
    for (const fn of this.listeners) fn();
  }

  private get s() {
    return this.session.state;
  }

  private get rules() {
    return this.session.rules;
  }

  // ---- Inputs ----

  /** Primary action on a tile (touch, left click, or confirm on the cursor). */
  tap(x: number, y: number): void {
    const m = this.mode;
    switch (m.kind) {
      case 'turnStart':
        this.mode = { kind: 'idle' };
        this.cursor = homeTile(this.s);
        this.follow = true;
        break;
      case 'gameOver':
      case 'ai':
        return;
      case 'idle':
        this.tapIdle(x, y);
        break;
      case 'inspect':
      case 'range':
      case 'structure':
        this.mode = { kind: 'idle' };
        this.tapIdle(x, y);
        break;
      case 'selected':
        this.tapSelected(m, x, y);
        break;
      case 'menu':
        this.cancel();
        return;
      case 'target':
        this.tapTarget(m, x, y);
        break;
    }
    this.changed();
  }

  private tapIdle(x: number, y: number): void {
    const view = this.session.view();
    const u = visibleUnitAt(this.s, view, x, y);
    const again = sameTile(this.cursor, x, y);
    this.cursor = [x, y];
    if (u) {
      const mine = u.owner === this.s.current && !u.done;
      if (mine && !this.allow('select', [x, y])) return;
      this.mode = { kind: mine ? 'selected' : 'inspect', unit: u.id, ...destinations(this.s, this.rules, u, view) };
      return;
    }
    // A second tap on a structure's tile acts as on open ground: a factory's build menu, else the game menu.
    const opened = (!again && structureMode(this.s, this.rules, x, y)) || buildMode(this.s, this.rules, x, y);
    if (opened) this.mode = opened;
    else if (again) this.openMainMenu();
  }

  private tapSelected(m: Extract<Mode, { kind: 'selected' }>, x: number, y: number): void {
    if (!this.allow('move', [x, y])) return;
    const idx = tileIndex(this.s, x, y);
    if (!m.ends.has(idx)) {
      this.mode = { kind: 'idle' };
      this.tapIdle(x, y);
      return;
    }
    const pending: Pending = { unit: m.unit, x, y, path: pathTo(this.s, m.reach, idx), drops: [] };
    this.cursor = [x, y];
    this.openActions(pending);
  }

  private tapTarget(m: Extract<Mode, { kind: 'target' }>, x: number, y: number): void {
    const valid = m.tiles.some((t) => sameTile(t, x, y));
    if (!valid) {
      this.openActions({ ...m.pending, drops: [] });
      return;
    }
    // Attacks and missiles take two taps on touch: the first shows the forecast.
    const twoStep = m.purpose === 'attack' || m.purpose === 'launch';
    if (twoStep && !sameTile(this.cursor, x, y)) {
      this.cursor = [x, y];
      return;
    }
    if (!this.allow(m.purpose === 'drop' ? 'dropTile' : 'target', [x, y])) return;
    this.cursor = [x, y];
    switch (m.purpose) {
      case 'attack':
      case 'repair':
      case 'launch':
        this.play(m.pending, { type: m.purpose, x, y });
        break;
      case 'drop': {
        if (m.cargo === undefined) break;
        const pending = { ...m.pending, drops: [...m.pending.drops, { unit: m.cargo, x, y }] };
        if (droppableCargo(this.session, pending).length) {
          this.openMenu(
            { kind: 'unloadMore', index: 0, items: [{ id: 'unload', enabled: true }, { id: 'wait', enabled: true }] },
            pending,
          );
        } else {
          this.play(pending, { type: 'unload', drops: pending.drops });
        }
        break;
      }
    }
  }

  /** Pointer moved over a tile (mouse). */
  hover(x: number, y: number): void {
    if (this.mode.kind === 'menu' || this.mode.kind === 'turnStart' || this.mode.kind === 'ai' || sameTile(this.cursor, x, y)) return;
    this.cursor = [x, y];
    this.follow = false;
    this.changed();
  }

  /** Arrow keys, D-pad, stick: moves the cursor, or the highlight in a menu. */
  moveCursor(dx: number, dy: number): void {
    const m = this.mode;
    if (m.kind === 'menu') {
      const n = m.menu.items.length;
      if (n) m.menu.index = (m.menu.index + (dy || dx) + n) % n;
      this.onSound?.('ui:menuCursor');
    } else if (m.kind === 'target' && m.purpose !== 'launch') {
      this.cycleTarget(m.tiles, dx + dy >= 0 ? 1 : -1);
      this.onSound?.('ui:targetCursor');
    } else if (m.kind === 'turnStart' || m.kind === 'gameOver' || m.kind === 'ai') {
      return;
    } else {
      const [x, y] = this.cursor;
      this.cursor = steppedTile(this.s, this.cursor, dx, dy);
      this.follow = true;
      if (!sameTile(this.cursor, x, y)) this.onSound?.('ui:cursor');
    }
    this.changed();
  }

  private cycleTarget(tiles: Tile[], dir: number): void {
    const next = cycledTile(tiles, this.cursor, dir);
    if (!next) return;
    this.cursor = next;
    this.follow = true;
  }

  /** A / Enter / Space. */
  confirm(): void {
    const m = this.mode;
    if (m.kind === 'menu') {
      const item = m.menu.items[m.menu.index];
      if (item) this.choose(item.id);
      return;
    }
    this.tap(this.cursor[0], this.cursor[1]);
  }

  /** B / Escape / right click. Returns false when there was nothing to cancel. */
  cancel(): boolean {
    if (this.info) {
      this.info = null;
      this.changed();
      return true;
    }
    const m = this.mode;
    if (!this.allow('cancel', this.cursor)) return true;
    switch (m.kind) {
      case 'selected':
      case 'inspect': {
        const u = unitById(this.s, m.unit);
        if (u) this.cursor = [u.x, u.y];
        this.mode = { kind: 'idle' };
        break;
      }
      case 'range':
      case 'structure':
        this.mode = { kind: 'idle' };
        break;
      case 'menu':
        if (m.pending && m.menu.kind === 'actions') this.select(m.pending.unit, [m.pending.x, m.pending.y]);
        else if (m.pending) this.openActions({ ...m.pending, drops: [] });
        else this.mode = { kind: 'idle' };
        break;
      case 'target':
        this.cursor = [m.pending.x, m.pending.y];
        this.openActions({ ...m.pending, drops: [] });
        break;
      default:
        return false;
    }
    this.onSound?.('ui:close');
    this.soundKind = this.mode.kind;
    this.changed();
    return true;
  }

  private select(id: number, cursor: Tile): void {
    const u = unitById(this.s, id);
    if (!u) {
      this.mode = { kind: 'idle' };
      return;
    }
    this.mode = { kind: 'selected', unit: id, ...destinations(this.s, this.rules, u, this.session.view()) };
    this.cursor = cursor;
  }

  /** Nothing selected nor open (the inputs open the menu on cancel). */
  get idle(): boolean {
    return this.mode.kind === 'idle';
  }

  /** Shoulder buttons / Tab: jump to the next (or previous) unit that can still act. */
  cycleUnit(dir: 1 | -1): void {
    const m = this.mode;
    if (m.kind === 'target' && m.purpose !== 'launch') {
      this.cycleTarget(m.tiles, dir);
      this.changed();
      return;
    }
    if (!isBrowsing(m)) return;
    const next = nextReadyTile(this.s, this.cursor, dir);
    if (!next) return;
    this.mode = { kind: 'idle' };
    this.cursor = next;
    this.follow = true;
    this.changed();
  }

  /** A press held on (x, y) while browsing (the games' B, Dual Strike's held stylus): the fire range of the unit there until `hideRange`; false when none can fire. */
  showRange(x: number, y: number): boolean {
    const mode = isBrowsing(this.mode) ? rangeMode(this.s, this.rules, this.session.view(), x, y) : null;
    if (!mode) return false;
    this.cursor = [x, y];
    this.mode = mode;
    this.changed();
    return true;
  }

  /** The press that showed a fire range is over. */
  hideRange(): void {
    if (this.mode.kind !== 'range') return;
    this.mode = { kind: 'idle' };
    this.changed();
  }

  /** Long press on a tile with no range to show / right click on nothing to cancel / Y: info sheet of a tile. */
  showInfo(x: number, y: number): void {
    this.info = [x, y];
    this.changed();
  }

  openMainMenu(): void {
    if ((!isBrowsing(this.mode) && this.mode.kind !== 'selected') || !this.allow('menu', this.cursor)) return;
    this.openMenu({ kind: 'main', index: 0, items: mainMenuItems(this.session) }, undefined);
    this.changed();
  }

  /**
   * Takes back the last action (`Session.undo`): nothing is selected, and the cursor goes to
   * where the action began (the unit that moved, the base that deployed).
   */
  undo(): void {
    if (this.session.undoBlock() || !this.allow('undo', this.cursor)) return;
    const a = this.session.undo();
    this.mode = { kind: 'idle' };
    this.info = null;
    this.toast = null;
    const u = a.type === 'move' ? unitById(this.s, a.unit) : undefined;
    const at: Tile | null = u ? [u.x, u.y] : a.type === 'build' ? [a.x, a.y] : null;
    if (at) {
      this.cursor = at;
      this.follow = true;
    }
    this.hooks.onUndo?.();
    this.changed();
  }

  canPower(which: Exclude<PowerState, 'none'>): boolean {
    return canUsePower(this.s, this.rules, this.s.current, which);
  }

  canTagPower(): boolean {
    return canUseTagPower(this.s, this.rules, this.s.current);
  }

  /** Picks a menu entry (click or confirm). */
  choose(id: string): void {
    const m = this.mode;
    if (m.kind !== 'menu') return;
    const item = m.menu.items.find((i) => i.id === id);
    if (!item?.enabled) return;
    const p = m.pending;
    const at = m.menu.at;
    switch (m.menu.kind) {
      case 'actions':
        if (p) this.chooseAction(id as ActionId, p);
        break;
      case 'unloadPick':
        if (p) this.enter(dropMode(this.session, p, Number(id)));
        break;
      case 'unloadMore':
        if (p && id === 'wait') this.play(p, { type: 'unload', drops: p.drops });
        else if (p) this.enter(unloadMode(this.session, p));
        break;
      case 'build':
        if (at) this.run({ type: 'build', x: at[0], y: at[1], unitType: id as UnitTypeId });
        break;
      case 'main': {
        this.mode = { kind: 'idle' };
        const confirm = confirmItems(id);
        if (id === 'endTurn') this.endTurn();
        // Resigning and restarting ask again: the same menu with only the confirmation and Cancel.
        else if (confirm) this.openMenu({ kind: 'main', index: 0, items: confirm }, undefined);
        else if (id === 'resignYes') this.run({ type: 'resign' });
        else if (id === 'restartYes') this.hooks.onRequest?.('restart');
        else if (id === 'undo') return this.undo();
        else if (id === 'cancel') return this.changed();
        else if (id === 'power' || id === 'superPower') this.run({ type: 'power', which: id });
        else if (id === 'tagPower') this.run({ type: 'tagPower' });
        else if (id === 'swap' || id === 'tagSwap') this.swapCo();
        else this.hooks.onRequest?.(id as 'rules' | 'settings' | 'quit');
        break;
      }
    }
    this.changed();
  }

  private chooseAction(id: ActionId, p: Pending): void {
    const input = menuInput(id);
    if (input && !this.allow(input, [p.x, p.y])) return;
    switch (id) {
      case 'attack':
      case 'repair':
      case 'launch':
        this.enter(targetMode(this.session, id, p));
        if (id === 'attack') this.follow = true;
        break;
      case 'unload':
        this.enter(unloadMode(this.session, p));
        break;
      default:
        this.play(p, { type: id } as Then);
    }
  }

  /** Enters a unit order's next mode; a target mode puts the cursor on its first tile (a silo's blast follows the cursor). */
  private enter(mode: Mode | null): void {
    if (!mode) return;
    this.mode = mode;
    const first = mode.kind === 'target' && mode.purpose !== 'launch' ? mode.tiles[0] : undefined;
    if (first) this.cursor = [first[0], first[1]];
  }

  private openActions(p: Pending): void {
    this.enter(actionsMode(this.session, p));
  }

  private openMenu(menu: Menu, pending: Pending | undefined): void {
    this.mode = pending ? { kind: 'menu', menu, pending } : { kind: 'menu', menu };
  }

  endTurn(confirmed = false): void {
    const held = !confirmed && this.mode.kind !== 'ai' && (!this.allow('end', this.cursor) || this.hooks.beforeEndTurn?.());
    if (held) {
      this.changed();
      return;
    }
    this.run({ type: 'endTurn' });
    if (this.mode.kind !== 'gameOver') this.beginTurn();
    this.changed();
  }

  /** The real-time limit's clock ran out on the person's turn (`time-limit.ts`): the game ends there, whatever was open. */
  timeUp(): void {
    this.run({ type: 'timeUp' });
    this.changed();
  }

  /** Swap of the tag pair: ends the turn, except in the front half of a tag power. */
  swapCo(): void {
    const player = this.s.current;
    this.run({ type: 'swap' });
    if (this.mode.kind !== 'gameOver' && this.s.current !== player) this.beginTurn();
    this.changed();
  }

  activateTagPower(): void {
    if (!this.canTagPower() || !isBrowsing(this.mode)) return;
    this.run({ type: 'tagPower' });
    this.changed();
  }

  activatePower(which: Exclude<PowerState, 'none'>): void {
    if (!this.canPower(which) || !isBrowsing(this.mode)) return;
    this.run({ type: 'power', which });
    this.changed();
  }

  /** The guidance lets the person's input through (always, without one). */
  private allow(ask: GuideAsk, tile: Tile): boolean {
    return this.hooks.guide?.(ask, tile) ?? true;
  }

  private play(p: Pending, then: Then): void {
    this.run({ type: 'move', unit: p.unit, path: p.path, then });
    this.cursor = [p.x, p.y];
  }

  /** Plays an action; false when the engine refused it (the state is unchanged). */
  private run(a: Parameters<Session['apply']>[0]): boolean {
    let r: ReturnType<Session['apply']>;
    try {
      r = this.session.apply(a);
    } catch (e) {
      const message = e instanceof ActionError ? e.message : String(e);
      const computer = this.session.isAi();
      if (!computer) this.toast = refusalKey(message);
      this.hooks.onError?.(message, computer);
      this.mode = this.afterAction();
      return false;
    }
    if (r.trapped) this.toast = 'hints.trapped';
    const deployed = r.events.find((e) => e.type === 'deployed');
    if (deployed?.type === 'deployed') {
      this.toast = `events.${deployed.kind}`;
      this.toastPlayer = deployed.player;
    }
    if (r.events.some((e) => e.type === 'gameOver')) this.over = true;
    try {
      this.hooks.onAction?.(r.events, r.trapped);
    } catch (e) {
      // The action is played: a screen that failed to show it must not stop the game's flow.
      console.error('action not shown', e);
    }
    this.mode = this.afterAction();
    return true;
  }

  private afterAction(): Mode {
    return this.over || this.s.winnerTeam !== null ? { kind: 'gameOver' } : { kind: 'idle' };
  }
}

