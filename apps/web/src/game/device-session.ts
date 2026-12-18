import { ActionError, type Action, type GameState, type MapDef, type UnitTypeId } from '@awm/engine';
import type { AiLevel } from '@awm/ai';
import {
  canonicalJson,
  deviceGameSetup,
  forcePass,
  ownTurn,
  playPendingTurns,
  playTurnsAfter,
  replayDevices,
  settleTurn,
  type DeviceChunk,
  type DeviceCheckpoint,
  type DeviceEntry,
  type DevicePosition,
  type DeviceProgress,
  type DeviceReplay,
  type DevicesLog,
  type DeviceTurn,
  type MatchKind,
  type MatchOutcome,
  type MatchService,
  type Seat,
  type SeatPlan,
} from '@awm/online';
import { isNetworkFailure, withholdsFunds, seatTeam, type OnlineBattle, type PlayedStep } from './online-battle.js';
import { LocalGame, replaceState, Session, type UndoBlock } from './session.js';

/**
 * A battle between devices on this device's seat (docs/MATCHES.md § 13): the log is replayed here
 * with the engine and checked (`replayDevices`), the computer's turns are played here (`playPendingTurns`,
 * `playTurnsAfter`), and the server only relays what the humans send. Two positions are kept:
 * the **truth**, the log replayed to its last entry (what a checkpoint keeps), and the **presented**
 * state the screen shows (`state`, one object changed in place), which lags behind it by the actions
 * still queued: other seats' turns and the computer's, presented one by one like a server battle's steps.
 */

/** An action waiting to be presented, and the army whose clock ran out when it is the `endTurn` that clock forced, else null. */
interface Queued {
  action: Action;
  timedOut: Seat | null;
}

/** Why the battle cannot go on: the log entry that failed the checks (the position shown is the last good one before it) and why. */
export interface DeviceBreak {
  seq: number;
  reason: string;
  detail?: string;
}

/** The own turn once it began: the position undo goes back to (the pending turns are presented), and the log's length then. */
interface TurnStart {
  state: GameState;
  orders: Map<UnitTypeId, number>;
  logAt: number;
}

/** The own turn, from the forced and computer turns pending before it (`pending`) to the first order. */
interface OwnTurn {
  pending: DeviceChunk;
  began: TurnStart | null;
}

/** The chunk this device sends, and the position the battle is in once the server accepts it. */
interface Held {
  turns: DeviceTurn[];
  ended: MatchOutcome | null;
  end: DevicePosition;
  /** How many of `turns` are queued or presented already (the pending turns and the own one); the others follow the send. */
  shown: number;
  /** The sender's own turn is in the chunk: it ended a turn (else the chunk holds only forced and computer turns). */
  own: boolean;
  /** A send was tried: the first is the flow's (`sendable`), the retries the polling's (`sync`). */
  tried: boolean;
}

/** What replaying a log's entries gave: where it got to, the entries that replay, and the entry that stopped it if one did. */
interface Replayed {
  cp: DeviceCheckpoint;
  good: DeviceEntry[];
  broken: DeviceBreak | null;
}

/** The actions of `turns` in order, with the turns the clock forced marked: `progress` is the walk's before the first. */
function queuedTurns(progress: DeviceProgress, turns: readonly DeviceTurn[]): { queued: Queued[]; progress: DeviceProgress } {
  let p = progress;
  const queued: Queued[] = [];
  for (const turn of turns) {
    const timedOut = p.forced[turn.seat]?.[0] === 'endTurn' ? turn.seat : null;
    queued.push(...turn.actions.map((action) => ({ action, timedOut })));
    p = settleTurn(p, turn);
  }
  return { queued, progress: p };
}

/** The actions of the log's `entries` after `from`: a chunk's turns, and nothing of a resignation or a clock's turn (its forced action comes with the next chunk). */
function queuedEntries(plan: SeatPlan, from: DeviceProgress, entries: readonly DeviceEntry[]): Queued[] {
  let p = from;
  const queued: Queued[] = [];
  for (const e of entries) {
    if (e.kind === 'turn') {
      const turns = queuedTurns(p, e.turns);
      queued.push(...turns.queued);
      p = turns.progress;
    } else {
      p = forcePass(plan, p, e.seat, e.kind === 'resign' ? 'resign' : e.action);
    }
  }
  return queued;
}

const checkpointOf = (r: Extract<DeviceReplay, { ok: true }>): DeviceCheckpoint => ({ seq: r.seq, state: r.state, progress: r.progress });

/** The actions of a chunk this device sent that follow the ones it showed already (the computer's turns after its own). */
function afterShown(held: Held, before: DeviceProgress): Queued[] {
  const shown = held.turns.slice(0, held.shown).reduce((n, t) => n + t.actions.length, 0);
  return queuedTurns(before, held.turns).queued.slice(shown);
}

export class DeviceSession extends LocalGame implements OnlineBattle {
  readonly kind: MatchKind = 'devices';
  turnsEnded = 0;
  /** Set once the log fails the replay's checks (or this device cannot play on): the screen offers to resign, nothing else. */
  broken: DeviceBreak | null = null;
  private readonly plan: SeatPlan;
  /** The log replayed to its last entry: the seat's own turn and the chunks are built from it. */
  private truth: DeviceCheckpoint;
  /** The last position the screen presented whole (nothing queued): what a device keeps to present only what follows when it is opened again. */
  private anchor: DeviceCheckpoint;
  /** Actions of the other seats and of the computer the screen has not presented yet, oldest first. */
  private queue: Queued[] = [];
  private own: OwnTurn | null = null;
  private held: Held | null = null;
  /** The battle's end was presented (its `gameOver` event, or the end step a resignation needs). */
  private finished = false;
  /** The end the server reports for a log this device cannot replay (`broken`): the position shown stops at the last good entry, but the battle is over all the same. */
  private reported: MatchOutcome | null = null;

  /**
   * `log` is the battle as the server holds it (`MatchService.devicesLog`, only the entries after `kept`
   * when there is one), `map` the one this device rebuilt for it (checked against the fingerprint by the
   * caller) and `seat` the army this device's player plays. `kept` is a checkpoint this device presented
   * earlier: what the log holds after it is presented step by step; without one, the screen opens on the
   * battle as it stands. Throws only when the game cannot even be started from the setup.
   */
  constructor(
    readonly id: string,
    log: DevicesLog,
    map: MapDef,
    readonly seat: Seat,
    private service: MatchService,
    kept?: DeviceCheckpoint,
  ) {
    super(deviceGameSetup(log.setup, map, log.seats));
    this.plan = log.setup.plan;
    const entries = log.entries.filter((e) => e.seq > (kept?.seq ?? 0));
    const replayed = this.replayed(entries, kept);
    this.truth = replayed.cp;
    this.broken = replayed.broken ?? (log.progress ? null : { seq: 0, reason: 'notStarted' });
    this.report(log);
    if (kept) {
      replaceState(this.state, structuredClone(kept.state));
      this.queue = queuedEntries(this.plan, kept.progress, replayed.good);
      this.anchor = kept;
    } else {
      replaceState(this.state, structuredClone(this.truth.state));
      if (this.closing) this.conclude();
      this.anchor = this.truth;
    }
    this.begin();
    this.arrive();
  }

  // ---- What the screen and the flow read ----

  /** The battle's change this device's log is at (the truth's, which may be ahead of what is presented). */
  get seq(): number {
    return this.truth.seq;
  }

  get waiting(): boolean {
    return this.queue.length > 0 || this.closing;
  }

  /** The battle is over and the screen has presented it. */
  get ended(): boolean {
    return this.outcome !== null && !this.waiting;
  }

  /** The seat may give orders: its turn has begun (the turns before it presented), nothing waits, the log is sound. */
  mine(): boolean {
    return this.broken === null && !!this.own?.began && !this.waiting;
  }

  /** A chunk this device built waits for the server to accept it (it ended its turn, or was defeated before it); the battle is not over for the server until it has. */
  get unsent(): boolean {
    return this.held !== null;
  }

  /** The chunk was not sent yet: the flow sends it, then the polling retries it (`sync`). */
  get sendable(): boolean {
    return this.held !== null && !this.held.tried;
  }

  /** What this device keeps to open the battle again presenting only what happened after: the log replayed to the last position shown whole. */
  checkpoint(): DeviceCheckpoint {
    return this.anchor;
  }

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
    return seatTeam(this.state, this.seat);
  }

  fundsWithheld(player: number): boolean {
    return withholdsFunds(this.state, this.seat, player);
  }

  // ---- The own turn ----

  /** Only the turn's own orders can be taken back, one step. */
  override undoBlock(): UndoBlock | null {
    const began = this.own?.began;
    return this.mine() && began && this.log.length > began.logAt ? super.undoBlock() : 'none';
  }

  /** Plays an order of the seat's turn on the state shown; the turn passing (or the battle ending) builds the chunk to send. */
  override apply(a: Action): ReturnType<LocalGame['apply']> {
    if (!this.mine()) throw new ActionError('not your turn');
    const played = super.apply(a);
    if (this.state.winnerTeam !== null || this.state.current !== this.seat) this.seal();
    return played;
  }

  /** The turn's state again from its start, then its actions but the last: no replay of the whole battle. */
  protected override rebuild(log: readonly Action[]): Session {
    const began = this.own?.began;
    if (!began) throw new ActionError('nothing to undo');
    const back = new Session(this.setup);
    replaceState(back.state, structuredClone(began.state));
    for (const [type, n] of began.orders) back.orders.set(type, n);
    for (const a of log.slice(began.logAt)) back.apply(a);
    return back;
  }

  /** The turn is over: its chunk is the pending turns, the own turn and the computer's after it, as `walkChunk` takes it. */
  private seal(): void {
    const { own } = this;
    if (!own?.began) return;
    const turn = ownTurn(own.began.state, this.state, this.seat, this.log.slice(own.began.logAt));
    const after = playTurnsAfter(this.rules, this.plan, { state: this.state, progress: own.pending.progress }, turn);
    this.own = null;
    if (!after.ok) return this.fail(after.reason, after.detail);
    const { turns, ended, state, progress } = after.value;
    this.held = { turns: [...own.pending.turns, turn, ...turns], ended, end: { state: structuredClone(state), progress }, shown: own.pending.turns.length + 1, own: true, tried: false };
  }

  /**
   * Sends the chunk (`OnlineError` when the server refuses it or cannot be reached: it is kept, and a later
   * `send` or `sync` sends the same content, which the server answers as it did the first time). Once
   * accepted, the truth is the chunk's end and the computer turns after the own one are queued.
   */
  async send(): Promise<void> {
    const held = this.held;
    if (!held) return;
    held.tried = true;
    const reply = await this.service.sendTurn(this.id, this.truth.seq, held.turns, held.ended);
    const before = this.truth.progress;
    this.truth = { seq: reply.seq, state: held.end.state, progress: reply.progress };
    this.accepted(held);
    this.queue.push(...afterShown(held, before));
    this.begin();
    this.arrive();
  }

  private accepted(held: Held): void {
    this.held = null;
    if (held.own) this.turnsEnded++;
  }

  // ---- The other seats ----

  /** The next action of the other seats or the computer, played on the state shown; null when none waits. */
  next(): Promise<PlayedStep | null> {
    const item = this.queue.shift();
    const step = item ? this.present(item) : this.closing ? this.conclude() : null;
    this.arrive();
    return Promise.resolve(step);
  }

  private present({ action, timedOut }: Queued): PlayedStep | null {
    try {
      const played = super.apply(action);
      if (played.events.some((e) => e.type === 'gameOver')) this.finished = true;
      return { action: played.action, events: played.events, trapped: false, timedOut, glimpse: [] };
    } catch (e) {
      // The engine refuses what the replay accepted here: this device and the log no longer agree.
      this.fail('desync', e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  /** The battle ended without the engine's `gameOver` (a resignation): the end the server walked is shown as the engine shows its own. */
  private conclude(): PlayedStep {
    const winnerTeam = this.outcome?.winnerTeam ?? null;
    this.state.winnerTeam = winnerTeam;
    this.finished = true;
    return { action: null, events: [{ type: 'gameOver', winnerTeam }], trapped: false, timedOut: null, glimpse: [] };
  }

  /** How the battle ended, as the replayed log says, or as the server does when the log does not replay. */
  private get outcome(): MatchOutcome | null {
    return this.truth.progress.ended ?? this.reported;
  }

  private get closing(): boolean {
    return this.outcome !== null && !this.finished && this.state.winnerTeam === null;
  }

  /** A broken battle's end comes from the server's progress, as nothing here replays it. */
  private report(log: DevicesLog): void {
    if (this.broken && log.progress?.ended) this.reported = log.progress.ended;
  }

  /**
   * Resigns the battle (at any time, `MatchService.resign`); what it changes comes with the log (`sync`).
   * A battle that fails the checks cannot be replayed to see what the resignation did, so it is over for this seat
   * once the server took it (no winner when the battle goes on without the seat), and the screen ends as for any battle.
   */
  async resign(): Promise<void> {
    await this.service.resign(this.id);
    if (this.broken) this.reported ??= { winnerTeam: null };
    await this.sync();
  }

  /**
   * Sends the chunk still held (the retry of one the server did not answer), then reads the log's
   * new entries: they are replayed from the truth and their actions queued. `OnlineError` when the
   * server cannot be reached; a refused chunk is answered by the log (it moved on without this seat's turn).
   */
  async sync(): Promise<void> {
    if (this.held) {
      try {
        await this.send();
      } catch (e) {
        if (isNetworkFailure(e)) throw e;
      }
    }
    this.take(await this.service.devicesLog(this.id, this.truth.seq));
  }

  /** Takes in the log's new entries: queues their actions, or, when they are not the turn this device was playing, starts again from what they say. */
  private take(log: DevicesLog): void {
    this.report(log);
    const entries = log.entries.filter((e) => e.seq > this.truth.seq);
    if (this.broken || !entries.length) return;
    const replayed = this.replayed(entries, this.truth);
    const before = this.truth.progress;
    const fresh = queuedEntries(this.plan, before, replayed.good);
    const held = this.held;
    this.broken = replayed.broken;
    if (!this.own && !held) {
      this.truth = replayed.cp;
      this.queue.push(...fresh);
    } else if (held && this.landed(replayed.good, held)) {
      // The server took the chunk and the answer was lost: what this device showed of it is not shown twice.
      this.accepted(held);
      this.truth = replayed.cp;
      this.queue.push(...afterShown(held, before), ...fresh.slice(queuedTurns(before, held.turns).queued.length));
    } else {
      this.truth = replayed.cp;
      this.rebase();
    }
    this.begin();
    this.arrive();
  }

  /** The log's first entry is the chunk this device holds, sent by this seat. */
  private landed(entries: readonly DeviceEntry[], held: Held): boolean {
    const [first] = entries;
    return first?.kind === 'turn' && first.seat === this.seat && canonicalJson(first.turns) === canonicalJson(held.turns);
  }

  /** The presented state goes to the truth at once, with nothing queued: the turn this device was playing is not the log's. */
  private rebase(): void {
    this.queue = [];
    this.own = null;
    this.held = null;
    replaceState(this.state, structuredClone(this.truth.state));
    if (this.closing) this.conclude();
  }

  // ---- Keeping up with the log ----

  /** The log replayed from `from` (the start without it); entries after a failed one are left out, and the position before it kept. */
  private replayed(entries: DeviceEntry[], from: DeviceCheckpoint | undefined): Replayed {
    const r = replayDevices(this.setup, this.plan, entries, from);
    if (r.ok) return { cp: checkpointOf(r), good: entries, broken: null };
    const good = entries.filter((e) => e.seq < r.seq);
    const last = replayDevices(this.setup, this.plan, good, from);
    if (!last.ok) throw new Error(`The battle cannot start from its setup: ${last.reason}${last.detail ? ` (${last.detail})` : ''}`);
    return { cp: checkpointOf(last), good, broken: { seq: r.seq, reason: r.reason, ...(r.detail !== undefined ? { detail: r.detail } : {}) } };
  }

  /**
   * The seat's turn comes up in the truth: the forced and computer turns pending before it are queued
   * to be presented, and the turn begins once they are (or, when the seat has none to play, they go
   * with the chunk at once: `held`).
   */
  private begin(): void {
    const { progress } = this.truth;
    if (this.broken || this.own || this.held || progress.current !== this.seat) return;
    const pending = playPendingTurns(this.rules, this.plan, this.truth);
    if (!pending.ok) return this.fail(pending.reason, pending.detail);
    const chunk = pending.value;
    this.queue.push(...queuedTurns(progress, chunk.turns).queued);
    if (chunk.complete) this.held = { turns: chunk.turns, ended: chunk.ended, end: { state: chunk.state, progress: chunk.progress }, shown: chunk.turns.length, own: false, tried: false };
    else this.own = { pending: chunk, began: null };
  }

  /** Nothing waits to be presented: the own turn begins from what is shown, and what is shown is the position to keep. */
  private arrive(): void {
    if (this.waiting) return;
    const { own } = this;
    if (own && !own.began) own.began = { state: structuredClone(this.state), orders: new Map(this.orders), logAt: this.log.length };
    this.anchor = this.truth;
  }

  private fail(reason: string, detail?: string): void {
    this.broken = { seq: this.truth.seq, reason, ...(detail !== undefined ? { detail } : {}) };
    this.queue = [];
    this.own = null;
    this.held = null;
  }
}
