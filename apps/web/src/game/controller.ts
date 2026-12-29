import { pathTo, tileIndex, unitById, type UnitTypeId } from '@awm/engine';
import { visibleUnitAt, type ActionId, type Tile } from '@awm/ai';
import { cycledTile, homeTile, nextReadyTile, sameTile, steppedTile } from './cursor.js';
import { menuInput } from './guide.js';
import { confirmItems, mainMenuItems } from './main-menu.js';
import { isOnlineBattle } from './online-battle.js';
import { isBrowsing, isWatching, type Menu, type MenuItem, type Mode, type Pending } from './modes.js';
import { actionsMode, dropMenu, dropMode, droppableCargo, orderStep } from './orders.js';
import { buildMode, rangeMode, structureMode } from './tile-modes.js';
import { TurnFlow } from './turn-flow.js';
import { moveRange } from './unit-range.js';

export type { UiRequest } from './turn-flow.js';

/**
 * The player's side of a turn, as a state machine with no graphics: what is
 * selected, which menu is open, where the cursor is. Every input method
 * (touch, mouse, keyboard, gamepad) drives it through the same few calls:
 * tap, hover, moveCursor, confirm, cancel, cycleUnit, showRange, showInfo, choose.
 * The turn's flow under them (actions played, the computer's turn, turn ends) is `TurnFlow`.
 */
export class Controller extends TurnFlow {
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
      case 'pending':
      case 'remote':
        return;
      case 'idle':
        this.tapIdle(x, y);
        break;
      case 'inspect':
      case 'range':
        this.mode = { kind: 'idle' };
        this.tapIdle(x, y);
        break;
      case 'structure':
        this.mode = { kind: 'idle' };
        this.tapIdle(x, y, true);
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

  /** `zoneShown`: a structure's zone was open, so a tap on it again reads as on open ground (the game menu). */
  private tapIdle(x: number, y: number, zoneShown = false): void {
    const view = this.session.view();
    const u = visibleUnitAt(this.s, view, x, y);
    const again = sameTile(this.cursor, x, y);
    this.cursor = [x, y];
    if (u) {
      const mine = u.owner === this.s.current && !u.done;
      if (mine && !this.allow('select', [x, y])) return;
      this.mode = { kind: mine ? 'selected' : 'inspect', unit: u.id, ...moveRange(this.s, this.rules, u, view) };
      return;
    }
    // A structure shows its zone whether or not the cursor was already there (a mouse hover or the A button
    // moves nothing); a tap on it while the zone is shown acts as on open ground: a factory's build menu, else the game menu.
    const opened = (!(again && zoneShown) && structureMode(this.s, this.rules, x, y)) || buildMode(this.s, this.rules, x, y);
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
      // A tap beside the tiles is a step back, which a lesson may refuse like B.
      if (this.allow('cancel', [x, y])) this.leaveTarget(m);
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
          this.cursor = [pending.x, pending.y];
          this.enter(dropMenu(this.session, pending));
        } else {
          this.play(pending, { type: 'unload', drops: pending.drops });
        }
        break;
      }
    }
  }

  /** Gives up picking a tile: back to the menu the pick came from, keeping the drops already chosen. */
  private leaveTarget(m: Extract<Mode, { kind: 'target' }>): void {
    this.cursor = [m.pending.x, m.pending.y];
    this.enter(dropMenu(this.session, m.pending, m.cargo));
  }

  /** One step back from the menu after a drop: the last unit dropped is aboard again. */
  private takeBackDrop(p: Pending): void {
    this.cursor = [p.x, p.y];
    this.enter(dropMenu(this.session, { ...p, drops: p.drops.slice(0, -1) }, p.drops.at(-1)?.unit));
  }

  /** Pointer moved over a tile (mouse). */
  hover(x: number, y: number): void {
    if (this.mode.kind === 'menu' || this.mode.kind === 'turnStart' || isWatching(this.mode) || sameTile(this.cursor, x, y)) return;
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
    } else if (m.kind === 'turnStart' || m.kind === 'gameOver' || isWatching(m)) {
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
        else if (m.pending) this.takeBackDrop(m.pending);
        else this.mode = this.rest();
        break;
      case 'target':
        this.leaveTarget(m);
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
    this.mode = { kind: 'selected', unit: id, ...moveRange(this.s, this.rules, u, this.session.view()) };
    this.cursor = cursor;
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
    // While an online battle's other seats play (days, perhaps), the menu still offers Options and Quit.
    const watching = this.mode.kind === 'remote';
    if ((!watching && !isBrowsing(this.mode) && this.mode.kind !== 'selected') || !this.allow('menu', this.cursor)) return;
    this.openMenu({ kind: 'main', index: 0, items: mainMenuItems(this.session, watching) }, undefined);
    this.changed();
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
      case 'unload':
        if (p) this.chooseOrder(item, p);
        break;
      case 'build':
        if (at) this.run({ type: 'build', x: at[0], y: at[1], unitType: id as UnitTypeId });
        break;
      case 'main': {
        this.mode = this.rest();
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
        else this.hooks.onRequest?.(id as 'rules' | 'settings' | 'cos' | 'quit');
        break;
      }
    }
    this.changed();
  }

  /** An entry of a unit's menu: a carried unit to drop, the Wait that ends the drops, else an order. */
  private chooseOrder(item: MenuItem, p: Pending): void {
    const input = menuInput(item.cargo === undefined ? (item.id as ActionId) : 'unload');
    if (input && !this.allow(input, [p.x, p.y])) return;
    if (item.cargo !== undefined) this.enter(dropMode(this.session, p, item.cargo));
    else if (p.drops.length) this.play(p, { type: 'unload', drops: p.drops });
    else this.chooseAction(item.id as ActionId, p);
  }

  private chooseAction(id: ActionId, p: Pending): void {
    const next = orderStep(this.session, id, p);
    if (next && 'kind' in next) this.enter(next);
    else if (next) this.play(p, next);
    if (id === 'attack') this.follow = true;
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

  /** Where closing the game menu leads: the turn, or an online battle's other seats still playing. */
  private rest(): Mode {
    const s = this.session;
    return isOnlineBattle(s) && !s.mine() && !this.over ? { kind: 'remote' } : { kind: 'idle' };
  }

  private openMenu(menu: Menu, pending: Pending | undefined): void {
    this.mode = pending ? { kind: 'menu', menu, pending } : { kind: 'menu', menu };
  }
}
