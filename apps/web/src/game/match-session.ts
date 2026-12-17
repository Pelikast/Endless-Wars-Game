import { unitById, visibleTiles, type Action, type GameEvent, type GameId, type GameState, type MapDef, type Ruleset, type Unit, type UnitTypeId } from '@awm/engine';
import type { AiLevel, View } from '@awm/ai';
import { applyViewDiff, OnlineError, rulesFor, type MatchService, type MatchStep, type MatchView } from '@awm/online';
import type { GameSession, GameSetup, UndoBlock } from './session.js';

/**
 * A battle refereed by the server (docs/MATCHES.md § 8): the game a seat plays on, which is its
 * view of the battle (`viewFor`), kept up to date by the steps the server sends. The device never
 * resolves an action: every order goes to the server, which answers with its step; the other
 * seats' steps wait in a queue until the screen presents them, one by one. Views and steps read
 * from the database have their keys reordered (jsonb), so nothing here compares them by their bytes.
 */

/** A step to present: the action as the seat saw it (null: it saw nothing of it) and its events. */
export interface PlayedStep {
  action: Action | null;
  events: GameEvent[];
  /** The order was cut short by an enemy hidden in fog (the server played Wait where it stopped). */
  trapped: boolean;
  /** The army whose turn the clock ended (the server's tick), else null. */
  timedOut: number | null;
  /** Units the step shows crossing the seat's sight that neither view holds, where it first saw them (`MatchStep.glimpse`). */
  glimpse: Unit[];
}

/** The message key of why the server refused an order (`match.refused.*`). */
export function matchRefusalKey(e: unknown): string {
  if (!(e instanceof OnlineError)) return 'match.refused.network';
  if (e.code === 'network' || e.code === 'server') return 'match.refused.network';
  const reason = e.reason ?? '';
  if (reason === 'stale' || reason === 'notYourTurn' || reason === 'ended' || reason === 'action') return `match.refused.${reason}`;
  if (reason.startsWith('undo.')) return 'match.refused.undo';
  return 'match.refused.other';
}

/**
 * The setup the screen reads of a battle: its public map (name, rules, battle backgrounds) over the
 * view's board, its armies and COs. It is never started from: the server holds the real one.
 */
function publicSetup(id: string, view: MatchView, base: GameId): GameSetup {
  const s = view.state;
  const map: MapDef = {
    formatVersion: 1,
    name: view.map?.name ?? '',
    width: s.width,
    height: s.height,
    tiles: s.tiles.map((t) => ({ terrain: t.terrain, owner: t.owner })),
    units: [],
    players: s.players.map((p) => ({ army: p.army, team: p.team })),
    rules: view.map?.rules ?? { base },
    ...(view.map?.landscape ? { landscape: view.map.landscape } : {}),
  };
  return { mapId: id, map, base, cos: s.players.map((p) => p.co?.id ?? null), tagCos: s.players.map((p) => p.tag?.co.id ?? null), seed: 0 };
}

/** Puts `next` in place of `target`'s content, keeping the object: the board and the inputs hold it. */
function replaceState(target: GameState, next: GameState): void {
  const loose: Partial<Record<keyof GameState, unknown>> = target;
  for (const k of Object.keys(target) as (keyof GameState)[]) if (!(k in next)) delete loose[k];
  Object.assign(target, next);
}

export class MatchSession implements GameSession {
  readonly setup: GameSetup;
  readonly rules: Ruleset;
  readonly exactRules: Ruleset;
  readonly state: GameState;
  readonly log: Action[] = [];
  readonly orders = new Map<UnitTypeId, number>();
  private head: MatchView;
  /** Other seats' steps the screen has not presented yet, oldest first. */
  private queue: MatchStep[] = [];
  /** Orders of the seat's turn on screen, and whether one was taken back already (undo goes one step back). */
  private turnOrders = 0;
  private undone = false;
  /** Turns this device's seat ended since the battle was opened (the notifications' question follows the first). */
  turnsEnded = 0;

  constructor(
    readonly id: string,
    view: MatchView,
    base: GameId,
    private service: MatchService,
  ) {
    this.head = view;
    this.state = structuredClone(view.state);
    this.setup = publicSetup(id, view, base);
    ({ rules: this.rules, exact: this.exactRules } = rulesFor(this.setup.map, base));
  }

  /** The army this device plays. */
  get seat(): number {
    return this.head.seat;
  }

  /** The battle's change the view is at. */
  get seq(): number {
    return this.head.seq;
  }

  /** The view as presented so far (the steps still queued are not in it): what the device keeps to replay the next ones later. */
  get presented(): MatchView {
    return this.head;
  }

  /** The battle is over (the view's `ended`). */
  get ended(): boolean {
    return this.head.ended !== null;
  }

  /** Every army of a battle is a person; on this device, only the seat's. */
  isAi(): boolean {
    return false;
  }

  aiLevel(): AiLevel {
    return 'normal';
  }

  /** One person plays on this device: no "day N" screen hides the board between turns. */
  humans(): number {
    return 1;
  }

  viewerTeam(): number {
    return this.state.players[this.seat]?.team ?? this.seat;
  }

  /** Another team's funds in fog: the view holds 0 for them (`viewFor`), and the screen shows "?" as the games do. */
  fundsWithheld(player: number): boolean {
    return this.state.fog && (this.state.players[player]?.team ?? player) !== this.viewerTeam();
  }

  view(): View {
    const team = this.viewerTeam();
    return { team, vis: visibleTiles(this.state, this.rules, team) };
  }

  /** The seat may give orders: its turn, the battle not over, every step before it presented. */
  mine(): boolean {
    return !this.ended && !this.queue.length && this.state.current === this.seat;
  }

  /** Other seats' steps wait to be presented. */
  get waiting(): boolean {
    return this.queue.length > 0;
  }

  /** The server says whether an order drew luck or showed something; this device knows only the turn's own orders. */
  undoBlock(): UndoBlock | null {
    if (!this.mine() || !this.turnOrders) return 'none';
    return this.undone ? 'once' : null;
  }

  /** Sends an order; resolves with what to present once the server played it (`OnlineError` when it refused). */
  async act(a: Action): Promise<PlayedStep> {
    const step = await this.service.act(this.id, this.seq, a);
    const played = await this.take(step);
    if (a.type === 'endTurn') this.turnsEnded++;
    if (step.events.some((e) => e.type === 'turn')) {
      this.turnOrders = 0;
      this.undone = false;
    } else {
      this.turnOrders++;
    }
    return { ...played, trapped: a.type === 'move' && step.action?.type === 'move' && step.action.path.length < a.path.length };
  }

  /** Takes the turn's last order back; the server refuses it when it drew luck or showed something. */
  async takeBack(): Promise<void> {
    const step = await this.service.undo(this.id, this.seq);
    await this.take(step);
    this.log.pop();
    this.turnOrders--;
    this.undone = true;
  }

  /** Resigns the battle (at any time, `MatchService.resign`); the step that tells it comes like another seat's (`sync`). */
  async resign(): Promise<void> {
    await this.service.resign(this.id);
    await this.sync();
  }

  /** Asks the server what changed since the view (the polling and the opening): queues the steps, or reloads the view when they no longer follow. */
  async sync(): Promise<void> {
    const { view, steps } = await this.service.view(this.id, this.seq + this.queue.length);
    this.receive(view, steps);
  }

  /**
   * Takes in the server's head view and its steps: those that follow the view (and the steps already
   * queued) wait to be presented; when they do not follow (the server no longer keeps them), the head view replaces it.
   */
  receive(view: MatchView, steps: MatchStep[]): void {
    const fresh = steps.filter((s) => s.seq > this.seq + this.queue.length);
    if (fresh[0]?.seq === this.seq + this.queue.length + 1) this.queue.push(...fresh);
    else if (view.seq > this.seq + this.queue.length) this.reload(view);
  }

  /** The next other seat's step, applied to the view; null when none waits. */
  async next(): Promise<PlayedStep | null> {
    const step = this.queue.shift();
    return step ? this.take(step) : null;
  }

  /** Applies a step's diff to the view; a step that does not follow it (one was missed) reloads the view and shows nothing. */
  private async take(step: MatchStep): Promise<PlayedStep> {
    const next = applyViewDiff(this.head, step.diff);
    if (!next) {
      this.reload((await this.service.view(this.id)).view);
      return { action: null, events: [], trapped: false, timedOut: null, glimpse: [] };
    }
    const type = step.action?.type === 'move' ? unitById(this.state, step.action.unit)?.type : undefined;
    const timedOut = step.cause === 'timeout' ? this.state.current : null;
    this.head = next;
    replaceState(this.state, structuredClone(next.state));
    if (step.action && step.cause !== 'undo') this.log.push(step.action);
    if (type) this.orders.set(type, (this.orders.get(type) ?? 0) + 1);
    return { action: step.action, events: step.events, trapped: false, timedOut, glimpse: step.glimpse ?? [] };
  }

  private reload(view: MatchView): void {
    this.queue = [];
    this.head = view;
    replaceState(this.state, structuredClone(view.state));
  }
}

/** How long the screen waits before asking the server again (docs/MATCHES.md § 7): 10 s, then 60 s once nothing came for 5 minutes. */
export function pollDelay(quietMs: number): number {
  return quietMs >= 5 * 60_000 ? 60_000 : 10_000;
}
