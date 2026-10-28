import {
  ActionError,
  canUsePower,
  canUseTagPower,
  pathTo,
  structureCovers,
  structureFireTiles,
  structureHealTiles,
  type Action,
  tileIndex, unitById, type GameEvent, type PowerState, type Reach, type Then, type Unit, type UnitTypeId } from '@awm/engine';
import {
  adjacentAllies,
  attackTargets,
  availableActions,
  buildOptions,
  destinations,
  dropTiles,
  readyUnits,
  threatTiles,
  visibleUnitAt,
  type ActionId,
  type Tile,
} from '@awm/ai';
import { nextAiAction } from '@awm/ai';
import type { Session } from './session.js';

/**
 * The player's side of a turn, as a state machine with no graphics: what is
 * selected, which menu is open, where the cursor is. Every input method
 * (touch, mouse, keyboard, gamepad) drives it through the same few calls:
 * tap, hover, moveCursor, confirm, cancel, cycleUnit, showInfo, choose.
 */

export type MenuKind = 'actions' | 'unloadPick' | 'unloadMore' | 'build' | 'main';
export interface MenuItem {
  id: string;
  enabled: boolean;
  /** Price, for the build menu. */
  cost?: number;
}
export interface Menu {
  kind: MenuKind;
  items: MenuItem[];
  index: number;
  /** Factory tile, for the build menu. */
  at?: Tile;
}

/** A move chosen but not played yet: the engine gets it with its follow-up action. */
export interface Pending {
  unit: number;
  x: number;
  y: number;
  path: Tile[];
  drops: { unit: number; x: number; y: number }[];
}

export type TargetPurpose = 'attack' | 'drop' | 'repair' | 'launch';

export type Mode =
  | { kind: 'turnStart' }
  /** The computer plays this turn: inputs only move the camera. */
  | { kind: 'ai' }
  | { kind: 'idle' }
  | { kind: 'selected'; unit: number; reach: Map<number, Reach>; ends: Set<number>; threat: Set<number> }
  | { kind: 'inspect'; unit: number; reach: Map<number, Reach>; ends: Set<number>; threat: Set<number> }
  /** A structure's next shot (red) or heal (green) zone, like a unit's range. */
  | { kind: 'structure'; id: number; fire: Set<number>; heal: Set<number> }
  | { kind: 'menu'; menu: Menu; pending?: Pending }
  | { kind: 'target'; purpose: TargetPurpose; tiles: Tile[]; pending: Pending; cargo?: number }
  | { kind: 'gameOver' };

/** Requests the controller cannot serve itself: screens owned by the UI. */
export type UiRequest = 'rules' | 'settings' | 'quit';

export interface ControllerHooks {
  onAction?: (events: GameEvent[], trapped: boolean) => void;
  onRequest?: (r: UiRequest) => void;
  onError?: (message: string) => void;
  /**
   * A person chose End: true holds the turn (a dialogue scene shows first), and the screen calls
   * `endTurn(true)` once it is over.
   */
  beforeEndTurn?: () => boolean;
}

const same = (a: Tile, x: number, y: number) => a[0] === x && a[1] === y;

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
  /** The game ended (a draw leaves the engine's winnerTeam at null). */
  over = false;
  /** Bumped on every change, so views can skip redundant work. */
  version = 0;
  private listeners = new Set<() => void>();

  constructor(
    readonly session: Session,
    private hooks: ControllerHooks = {},
  ) {
    this.cursor = this.homeTile();
    if (session.state.winnerTeam !== null) this.mode = { kind: 'gameOver' };
    else this.beginTurn();
  }

  /**
   * Start of a turn: the computer plays at once; a human gets the "day N"
   * screen, which also hides the board between two humans sharing the device.
   */
  private beginTurn(): void {
    if (this.session.isAi()) {
      this.mode = { kind: 'ai' };
    } else if (this.session.humans() > 1) {
      this.mode = { kind: 'turnStart' };
    } else {
      this.mode = { kind: 'idle' };
      this.cursor = this.homeTile();
      this.follow = true;
      // A scripted arrival at the start of this turn says so instead of the day banner.
      if (!this.toast) this.toast = 'turn.banner';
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
    this.run(a);
    if ((this.mode as Mode).kind === 'idle') this.mode = { kind: 'ai' };
    if (a.type === 'move' || a.type === 'build') {
      const dest = a.type === 'move' ? (a.path.at(-1) ?? null) : ([a.x, a.y] as Tile);
      const u = a.type === 'move' ? unitById(this.s, a.unit) : null;
      const at = dest ?? (u ? ([u.x, u.y] as Tile) : null);
      if (at) {
        this.cursor = [at[0], at[1]];
        this.follow = true;
      }
    }
    this.changed();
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
      if (kind === 'selected') this.onSound?.('ui:confirm');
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

  /** Where the cursor starts a turn: the first unit that can act, else the HQ. */
  private homeTile(): Tile {
    const u = readyUnits(this.s)[0];
    if (u) return [u.x, u.y];
    const i = this.s.tiles.findIndex((t) => t.terrain === 'hq' && t.owner === this.s.current);
    return i >= 0 ? [i % this.s.width, Math.floor(i / this.s.width)] : [0, 0];
  }

  // ---- What views read ----

  /** The unit being moved and where it stands for now (shown there before the move is played). */
  ghost(): { unit: Unit; x: number; y: number } | null {
    const p = this.mode.kind === 'menu' || this.mode.kind === 'target' ? this.mode.pending : undefined;
    const unit = p && unitById(this.s, p.unit);
    return p && unit ? { unit, x: p.x, y: p.y } : null;
  }

  /** Path preview from the selected unit to the cursor. */
  path(): Tile[] | null {
    if (this.mode.kind === 'selected') {
      const idx = tileIndex(this.s, this.cursor[0], this.cursor[1]);
      return this.mode.ends.has(idx) ? pathTo(this.s, this.mode.reach, idx) : null;
    }
    const g = this.mode.kind === 'menu' || this.mode.kind === 'target' ? this.mode.pending : undefined;
    return g ? g.path : null;
  }

  // ---- Inputs ----

  /** Primary action on a tile (touch, left click, or confirm on the cursor). */
  tap(x: number, y: number): void {
    const m = this.mode;
    switch (m.kind) {
      case 'turnStart':
        this.mode = { kind: 'idle' };
        this.cursor = this.homeTile();
        this.follow = true;
        break;
      case 'gameOver':
      case 'ai':
        return;
      case 'idle':
        this.tapIdle(x, y);
        break;
      case 'inspect':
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
    const again = same(this.cursor, x, y);
    this.cursor = [x, y];
    if (u) {
      const { reach, ends } = destinations(this.s, this.rules, u, view);
      const threat = threatTiles(this.s, this.rules, u, ends);
      for (const i of ends) threat.delete(i);
      const mine = u.owner === this.s.current && !u.done;
      this.mode = { kind: mine ? 'selected' : 'inspect', unit: u.id, reach, ends, threat };
      return;
    }
    const st = this.s.structures.find((o) => !o.destroyed && structureCovers(o, x, y));
    if (st && !again) {
      const idx = (t: [number, number][]) => new Set(t.map(([tx, ty]) => tileIndex(this.s, tx, ty)));
      this.mode = { kind: 'structure', id: st.id, fire: idx(structureFireTiles(this.s, this.rules, st)), heal: idx(structureHealTiles(this.s, this.rules, st)) };
      return;
    }
    const build = buildOptions(this.s, this.rules, x, y);
    if (build) {
      this.openMenu(
        { kind: 'build', at: [x, y], index: 0, items: build.map((b) => ({ id: b.type, enabled: b.affordable, cost: b.cost })) },
        undefined,
      );
      return;
    }
    if (again) this.openMainMenu();
  }

  private tapSelected(m: Extract<Mode, { kind: 'selected' }>, x: number, y: number): void {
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
    const valid = m.tiles.some((t) => same(t, x, y));
    if (!valid) {
      this.openActions({ ...m.pending, drops: [] });
      return;
    }
    // Attacks and missiles take two taps on touch: the first shows the forecast.
    const twoStep = m.purpose === 'attack' || m.purpose === 'launch';
    if (twoStep && !same(this.cursor, x, y)) {
      this.cursor = [x, y];
      return;
    }
    this.cursor = [x, y];
    switch (m.purpose) {
      case 'attack':
        this.play(m.pending, { type: 'attack', x, y });
        break;
      case 'repair':
        this.play(m.pending, { type: 'repair', x, y });
        break;
      case 'launch':
        this.play(m.pending, { type: 'launch', x, y });
        break;
      case 'drop': {
        if (m.cargo === undefined) break;
        const pending = { ...m.pending, drops: [...m.pending.drops, { unit: m.cargo, x, y }] };
        if (this.droppable(pending).length) {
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
    if (this.mode.kind === 'menu' || this.mode.kind === 'turnStart' || this.mode.kind === 'ai' || same(this.cursor, x, y)) return;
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
      this.cursor = [
        Math.max(0, Math.min(this.s.width - 1, this.cursor[0] + dx)),
        Math.max(0, Math.min(this.s.height - 1, this.cursor[1] + dy)),
      ];
      this.follow = true;
      if (!same(this.cursor, x, y)) this.onSound?.('ui:cursor');
    }
    this.changed();
  }

  private cycleTarget(tiles: Tile[], dir: number): void {
    if (!tiles.length) return;
    const i = tiles.findIndex((t) => same(t, this.cursor[0], this.cursor[1]));
    const next = tiles[(i + dir + tiles.length) % tiles.length];
    if (!next) return;
    this.cursor = [next[0], next[1]];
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
    switch (m.kind) {
      case 'selected':
      case 'inspect': {
        const u = unitById(this.s, m.unit);
        if (u) this.cursor = [u.x, u.y];
        this.mode = { kind: 'idle' };
        break;
      }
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
    const { reach, ends } = destinations(this.s, this.rules, u, this.session.view());
    const threat = threatTiles(this.s, this.rules, u, ends);
    for (const i of ends) threat.delete(i);
    this.mode = { kind: 'selected', unit: id, reach, ends, threat };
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
    if (m.kind !== 'idle' && m.kind !== 'inspect' && m.kind !== 'structure') return;
    const ready = readyUnits(this.s);
    const i = ready.findIndex((u) => same(this.cursor, u.x, u.y));
    const next = ready[i < 0 ? (dir > 0 ? 0 : ready.length - 1) : (i + dir + ready.length) % ready.length];
    if (!next) return;
    this.mode = { kind: 'idle' };
    this.cursor = [next.x, next.y];
    this.follow = true;
    this.changed();
  }

  /** Long press / right click on nothing to cancel / Y: info sheet of a tile. */
  showInfo(x: number, y: number): void {
    this.info = [x, y];
    this.changed();
  }

  openMainMenu(): void {
    if (this.mode.kind !== 'idle' && this.mode.kind !== 'inspect' && this.mode.kind !== 'structure' && this.mode.kind !== 'selected') return;
    const p = this.s.players[this.s.current];
    if (!p) return;
    const items: MenuItem[] = [{ id: 'endTurn', enabled: true }];
    if (p.co && this.rules.general.powers) {
      if (p.co.powerStars) items.push({ id: 'power', enabled: this.canPower('power') });
      if (p.co.superStars) items.push({ id: 'superPower', enabled: this.canPower('superPower') });
      if (p.tag) items.push({ id: 'tagPower', enabled: this.canTagPower() });
    }
    // Dual Strike: swap the COs (ends the turn), or hand over to the partner in a tag power.
    if (p.tag && p.tagHalf !== 'back') items.splice(1, 0, { id: p.tagHalf === 'front' ? 'tagSwap' : 'swap', enabled: true });
    items.push({ id: 'rules', enabled: true }, { id: 'settings', enabled: true }, { id: 'resign', enabled: true }, { id: 'quit', enabled: true });
    this.openMenu({ kind: 'main', index: 0, items }, undefined);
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
        if (p) this.pickDrop(p, Number(id));
        break;
      case 'unloadMore':
        if (p && id === 'wait') this.play(p, { type: 'unload', drops: p.drops });
        else if (p) this.startUnload(p);
        break;
      case 'build':
        if (at) this.run({ type: 'build', x: at[0], y: at[1], unitType: id as UnitTypeId });
        break;
      case 'main':
        this.mode = { kind: 'idle' };
        if (id === 'endTurn') this.endTurn();
        // Resigning asks again: the same menu with only the confirmation and Cancel.
        else if (id === 'resign') this.openMenu({ kind: 'main', index: 0, items: [{ id: 'resignYes', enabled: true }, { id: 'cancel', enabled: true }] }, undefined);
        else if (id === 'resignYes') this.run({ type: 'resign' });
        else if (id === 'cancel') return this.changed();
        else if (id === 'power' || id === 'superPower') this.run({ type: 'power', which: id });
        else if (id === 'tagPower') this.run({ type: 'tagPower' });
        else if (id === 'swap' || id === 'tagSwap') this.swapCo();
        else this.hooks.onRequest?.(id as 'rules' | 'settings' | 'quit');
        break;
    }
    this.changed();
  }

  private chooseAction(id: ActionId, p: Pending): void {
    const u = unitById(this.s, p.unit);
    if (!u) return;
    const view = this.session.view();
    const moved = u.x !== p.x || u.y !== p.y;
    switch (id) {
      case 'attack': {
        const tiles = attackTargets(this.s, this.rules, u, p.x, p.y, moved, view);
        this.mode = { kind: 'target', purpose: 'attack', tiles, pending: p };
        this.aimAt(tiles);
        this.follow = true;
        break;
      }
      case 'repair': {
        const tiles = adjacentAllies(this.s, u, p.x, p.y).map((o) => [o.x, o.y] as Tile);
        this.mode = { kind: 'target', purpose: 'repair', tiles, pending: p };
        this.aimAt(tiles);
        break;
      }
      case 'launch': {
        const tiles: Tile[] = [];
        for (let y = 0; y < this.s.height; y++) for (let x = 0; x < this.s.width; x++) tiles.push([x, y]);
        this.mode = { kind: 'target', purpose: 'launch', tiles, pending: p };
        break;
      }
      case 'unload':
        this.startUnload(p);
        break;
      default:
        this.play(p, { type: id } as Then);
    }
  }

  /** The cursor on the first of the tiles a target mode offers (the engine's options always offer one). */
  private aimAt(tiles: Tile[]): void {
    const first = tiles[0];
    if (first) this.cursor = [first[0], first[1]];
  }

  /** Cargo still aboard that has somewhere to go. */
  private droppable(p: Pending): Unit[] {
    const u = unitById(this.s, p.unit);
    if (!u) return [];
    const view = this.session.view();
    const taken = p.drops.map((d) => [d.x, d.y] as Tile);
    return u.cargo
      .filter((id) => !p.drops.some((d) => d.unit === id))
      .flatMap((id) => unitById(this.s, id) ?? [])
      .filter((c) => dropTiles(this.s, this.rules, u, c, p.x, p.y, view, taken).length > 0);
  }

  private startUnload(p: Pending): void {
    const cargo = this.droppable(p);
    const only = cargo.length === 1 ? cargo[0] : undefined;
    if (only) this.pickDrop(p, only.id);
    else this.openMenu({ kind: 'unloadPick', index: 0, items: cargo.map((c) => ({ id: String(c.id), enabled: true })) }, p);
  }

  private pickDrop(p: Pending, cargoId: number): void {
    const u = unitById(this.s, p.unit);
    const c = unitById(this.s, cargoId);
    if (!u || !c) return;
    const taken = p.drops.map((d) => [d.x, d.y] as Tile);
    const tiles = dropTiles(this.s, this.rules, u, c, p.x, p.y, this.session.view(), taken);
    this.mode = { kind: 'target', purpose: 'drop', tiles, pending: p, cargo: cargoId };
    this.aimAt(tiles);
  }

  private openActions(p: Pending): void {
    const u = unitById(this.s, p.unit);
    if (!u) return;
    const items = availableActions(this.s, this.rules, u, p.x, p.y, this.session.view()).map((id) => ({ id, enabled: true }));
    if (!items.length) return;
    this.openMenu({ kind: 'actions', index: 0, items }, p);
  }

  private openMenu(menu: Menu, pending: Pending | undefined): void {
    this.mode = pending ? { kind: 'menu', menu, pending } : { kind: 'menu', menu };
  }

  endTurn(confirmed = false): void {
    if (!confirmed && this.mode.kind !== 'ai' && this.hooks.beforeEndTurn?.()) {
      this.changed();
      return;
    }
    this.run({ type: 'endTurn' });
    if (this.mode.kind !== 'gameOver') this.beginTurn();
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
    if (!this.canTagPower() || (this.mode.kind !== 'idle' && this.mode.kind !== 'inspect' && this.mode.kind !== 'structure')) return;
    this.run({ type: 'tagPower' });
    this.changed();
  }

  activatePower(which: Exclude<PowerState, 'none'>): void {
    if (!this.canPower(which) || (this.mode.kind !== 'idle' && this.mode.kind !== 'inspect' && this.mode.kind !== 'structure')) return;
    this.run({ type: 'power', which });
    this.changed();
  }

  private play(p: Pending, then: Then): void {
    this.run({ type: 'move', unit: p.unit, path: p.path, then });
    this.cursor = [p.x, p.y];
  }

  private run(a: Parameters<Session['apply']>[0]): void {
    try {
      const r = this.session.apply(a);
      if (r.trapped) this.toast = 'hints.trapped';
      const deployed = r.events.find((e) => e.type === 'deployed');
      if (deployed?.type === 'deployed') {
        this.toast = `events.${deployed.kind}`;
        this.toastPlayer = deployed.player;
      }
      if (r.events.some((e) => e.type === 'gameOver')) this.over = true;
      this.hooks.onAction?.(r.events, r.trapped);
    } catch (e) {
      this.hooks.onError?.(e instanceof ActionError ? e.message : String(e));
    }
    this.mode = this.over || this.s.winnerTeam !== null ? { kind: 'gameOver' } : { kind: 'idle' };
  }
}

