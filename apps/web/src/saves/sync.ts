import { OnlineError, SAVE_SLOTS, type CloudSave, type OnlineService, type SaveSlot } from '@awm/online';
import type { LocalSlots } from './local.js';
import { PAYLOADS, PROGRESS_FORMAT, type SlotData } from './progress.js';
import { reconcileNewest, reconcileRecords, type Decision, type RemoteSlot, type SlotMeta } from './reconcile.js';

/**
 * Keeps the device's progress and the player's cloud saves in step. The device
 * is always written first (the game does it); the cloud gets the game slot at
 * the end of each turn, and everything is read back and reconciled at start,
 * at sign-in and when the network returns. Failed requests are retried with a
 * growing delay (never in a loop); nothing is sent while the browser says it is offline.
 */

/** What Options shows: no server in this build, signed out, offline, waiting to send, in step. */
export type CloudStatus = 'unavailable' | 'signedOut' | 'offline' | 'pending' | 'synced';

export interface SyncEnv {
  service(): OnlineService;
  slots: LocalSlots;
  /** A game is on screen: the device's game wins (its next end of turn would overwrite the cloud's). */
  playing(): boolean;
  /** The browser believes the network is there (`navigator.onLine`). */
  online(): boolean;
  timers?: Timers;
}

interface Timers {
  now(): number;
  set(fn: () => void, ms: number): unknown;
  clear(id: unknown): void;
}

/** Shortest gap between two sends of the game slot (turns of the computer can follow each other quickly). */
export const PUSH_GAP_MS = 10_000;
/** First retry after a failure, doubled each time up to the last. */
const RETRY_MS = 2_000;
const RETRY_MAX_MS = 300_000;
/** Reads of the cloud in one go when other devices keep writing first. */
const MAX_STALE = 3;

const browserTimers: Timers = { now: Date.now, set: (fn: () => void, ms: number): unknown => setTimeout(fn, ms), clear: (id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>) };

/** Each slot's rule (reconcile.ts); `playing` only matters to the game. */
const RULES: { [S in SaveSlot]: (local: SlotData[S], meta: SlotMeta, remote: RemoteSlot<SlotData[S]> | null, user: string, playing: boolean) => Decision<SlotData[S]> } = {
  game: reconcileNewest,
  records: (local, meta, remote, user) => reconcileRecords(local, meta, remote, user),
};

/** A cloud copy, validated on first use only (the game's replay is the costly part). */
function remoteSlot<S extends SaveSlot>(slot: S, row: CloudSave): RemoteSlot<SlotData[S]> {
  let value: { v: SlotData[S] | undefined } | null = null;
  return {
    revision: row.revision,
    read: () => {
      if (!value) {
        const checked = PAYLOADS[slot].decode(row.data);
        if (!checked.ok) console.error('cloud save refused', slot, checked.reason);
        value = { v: checked.ok ? checked.value : undefined };
      }
      return value.v;
    },
  };
}

export class CloudSync {
  private current: CloudStatus = 'signedOut';
  private listeners = new Set<(applied: boolean) => void>();
  private running = false;
  /** Asked again while a pass was under way. */
  private again = false;
  /** The next pass reads the cloud first (else it only sends the game slot). */
  private full = true;
  private timer: { id: unknown; at: number } | null = null;
  private failures = 0;
  private lastPush = -Infinity;
  private readonly timers: Timers;

  constructor(private env: SyncEnv) {
    this.timers = env.timers ?? browserTimers;
  }

  status(): CloudStatus {
    return this.current;
  }

  /** Called when the status changes, and with `applied` when the cloud's progress was written on the device. */
  onChange(cb: (applied: boolean) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** The device wrote a slot (end of a turn or of the game, a new record): its revision grows and the cloud gets it soon. */
  changed(slot: SaveSlot): void {
    const meta = this.env.slots.meta(slot);
    const user = this.env.service().user()?.id ?? (meta.pending ? meta.user : null);
    this.env.slots.setMeta(slot, { revision: meta.revision + 1, pending: true, user });
    // Records are merged with the cloud's, never sent blind.
    if (slot === 'records') this.full = true;
    if (this.current === 'synced') this.setStatus('pending');
    this.later(Math.max(0, this.lastPush + PUSH_GAP_MS - this.timers.now()));
  }

  /** Reads the cloud and reconciles now (start, sign-in, back online, a file imported). */
  sync(): void {
    this.full = true;
    this.clearTimer();
    void this.kick();
  }

  private emit(applied: boolean): void {
    for (const cb of this.listeners) cb(applied);
  }

  private setStatus(s: CloudStatus): void {
    if (s === this.current) return;
    this.current = s;
    this.emit(false);
  }

  private clearTimer(): void {
    if (this.timer) this.timers.clear(this.timer.id);
    this.timer = null;
  }

  /** A pass in `ms`, unless one is already due sooner. */
  private later(ms: number): void {
    const at = this.timers.now() + ms;
    if (this.timer && this.timer.at <= at) return;
    this.clearTimer();
    this.timer = { at, id: this.timers.set(() => ((this.timer = null), void this.kick()), ms) };
  }

  private async kick(): Promise<void> {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.again = false;
        await this.run();
      } while (this.again);
    } finally {
      this.running = false;
    }
  }

  private async run(): Promise<void> {
    const s = this.env.service();
    const user = s.user()?.id;
    if (!s.remote) return this.setStatus('unavailable');
    if (!user) return this.setStatus('signedOut');
    if (!this.env.online()) return this.setStatus('offline');
    try {
      let stale = 0;
      while (await this.pass(s, user)) {
        this.full = true;
        if (++stale >= MAX_STALE) throw new OnlineError('server', 'stale');
      }
      this.failures = 0;
      this.setStatus(SAVE_SLOTS.some((slot) => this.waiting(this.env.slots.meta(slot), user)) ? 'pending' : 'synced');
    } catch (e) {
      this.failed(e);
    }
  }

  /** A slot this account still has to send. */
  private waiting(meta: SlotMeta, user: string): boolean {
    return meta.pending && (meta.user === null || meta.user === user);
  }

  private failed(e: unknown): void {
    this.full = true;
    const code = e instanceof OnlineError ? e.code : null;
    if (code === 'signedOut') return this.setStatus('signedOut');
    const retry = code === 'network' || code === 'server' || (code === 'invalid' && e instanceof OnlineError && e.reason === 'tooMany');
    // Anything else is a refusal the next write will not fix by itself: it waits for the next change.
    if (!retry) console.error('cloud save failed', e);
    this.setStatus(code === 'network' ? 'offline' : 'pending');
    if (retry) this.later(Math.min(RETRY_MS * 2 ** this.failures++, RETRY_MAX_MS));
  }

  /** One pass over the slots; true when the cloud held a newer revision than a send (read it again). */
  private async pass(s: OnlineService, user: string): Promise<boolean> {
    const rows = this.full ? new Map((await s.listSaves()).map((r) => [r.slot, r])) : null;
    this.full = false;
    let applied = false;
    let stale = false;
    for (const slot of SAVE_SLOTS) {
      const done = await this.settle(s, slot, rows, user);
      applied ||= done.applied;
      stale ||= done.stale;
    }
    if (applied) this.emit(true);
    return stale;
  }

  /**
   * One slot: reconciled with its cloud copy when the cloud was read (`rows`), otherwise only the
   * game slot is sent when it waits (records are always merged with the cloud's first).
   */
  private async settle<S extends SaveSlot>(s: OnlineService, slot: S, rows: Map<SaveSlot, CloudSave> | null, user: string): Promise<{ applied: boolean; stale: boolean }> {
    const slots = this.env.slots;
    const meta = slots.meta(slot);
    const row = rows?.get(slot) ?? null;
    // A slot written by a newer version of the game is left alone until this one is updated.
    if (row && row.format > PROGRESS_FORMAT) return { applied: false, stale: false };
    let d: Decision<SlotData[S]> | null = null;
    if (rows) d = RULES[slot](slots.read(slot), meta, row && remoteSlot(slot, row), user, this.env.playing());
    else if (slot === 'game' && this.waiting(meta, user)) d = { meta, push: { revision: meta.revision, data: slots.read(slot) } };
    if (!d) return { applied: false, stale: false };
    if (d.apply !== undefined) slots.write(slot, d.apply);
    slots.setMeta(slot, d.meta);
    const stale = !!d.push && !(await this.send(s, slot, d.push.revision, PAYLOADS[slot].encode(d.push.data)));
    return { applied: d.apply !== undefined, stale };
  }

  /** Sends a slot; false when the cloud already had this revision or a newer one. */
  private async send(s: OnlineService, slot: SaveSlot, revision: number, data: Record<string, unknown>): Promise<boolean> {
    this.lastPush = this.timers.now();
    const stored = await s.putSave({ slot, revision, format: PROGRESS_FORMAT, data });
    if (!stored) return false;
    // A turn that ended during the request wrote a newer revision: that one is still to send.
    const meta = this.env.slots.meta(slot);
    if (meta.revision === revision) this.env.slots.setMeta(slot, { ...meta, pending: false });
    return true;
  }
}
