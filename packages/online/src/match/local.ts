import type { Action, MapDef } from '@awm/engine';
import { sha256Hex } from '../missions.js';
import { OnlineError, signedIn, validOrThrow, type OnlineService } from '../service.js';
import { drawCode } from './code.js';
import { planWithdrawal, withoutSeats, type Withdrawal } from './withdraw.js';
import { matchRules, createMatch, joinMatch, joinRefusal, matchPreview, seatsOf } from './lobby.js';
import { KEPT_STEPS, matchDeadline, matchRow, matchSummary, seatRows, stepsSince } from './rows.js';
import { checkMatchMap, teamsOf } from './maps.js';
import { checkMatchRequest } from './setup.js';
import { playMatch, timeoutMatch } from './turn.js';
import { matchView, publicMap } from './view.js';
import { sortMatches, type DevicesLog, type MatchService, type MatchSummary, type NewDevicesMatchRequest, type NewMatchRequest } from './service.js';
import type { MatchOutcome, MatchPreview, MatchRecord, MatchStep, MatchUpdate, Seat } from './types.js';
import { createDevicesMatch, devicesJoinRefusal, devicesPreview, joinDevicesMatch } from './devices/lobby.js';
import { resignDevices, submitDevicesTurn, timeoutDevices } from './devices/play.js';
import { deviceMatchRow, deviceSeatRows, devicesDeadline } from './devices/rows.js';
import type { DeviceEntry, DeviceRecord, DeviceRecordSource, DeviceReply, DeviceTurn, DeviceUpdate, MapFingerprint } from './devices/types.js';

/**
 * Online battles without a server (docs/MATCHES.md § 4.6): the same `playMatch` as the `match`
 * edge function, kept in memory (or wherever `storage` says). Any signed-in profile may take any
 * seat, so one device can play every army: unit tests, the e2e scenario, `?dev=norom`.
 */

interface StoredMatch {
  record: MatchRecord;
  /** Steps per seat, oldest first. */
  steps: MatchStep[][];
  /** When the turn clock runs out (ISO time; absent from battles kept before it was added). */
  deadline?: string | null;
  /** Cancelled by its creator before it started (field added 19/12/2026): gone from every list, its invitation refused. */
  cancelled?: boolean;
}

/** A battle between devices as `LocalMatches` keeps it: the pure core's record, its log (the server's `match_turns`), who made it and the turn clock. */
interface StoredDevices {
  record: DeviceRecord;
  log: DeviceEntry[];
  creator: string;
  deadline: string | null;
  /** As `StoredMatch.cancelled`. */
  cancelled?: boolean;
}

/** Everything `LocalMatches` keeps (plain JSON). */
export interface LocalMatchData {
  matches: Record<string, StoredMatch>;
  /** Battles between devices (field added 18/12/2026: data kept before it has none). */
  devices?: Record<string, StoredDevices>;
  /** Player names, as seen when they created or joined a battle. */
  names: Record<string, string>;
  next: number;
}

export interface LocalMatchStorage {
  load(): LocalMatchData | null;
  save(d: LocalMatchData): void;
}

export class LocalMatches implements MatchService {
  private d: LocalMatchData;

  constructor(
    private online: Pick<OnlineService, 'user' | 'get'>,
    private opts: { storage?: LocalMatchStorage; seed?: () => number; random?: (n: number) => Uint8Array; now?: () => number } = {},
  ) {
    this.d = opts.storage?.load() ?? { matches: {}, names: {}, next: 1 };
  }

  private save() {
    this.opts.storage?.save(this.d);
  }

  private devices(): Record<string, StoredDevices> {
    return (this.d.devices ??= {});
  }

  /** A battle between devices the player may read: `notFound` for any other battle, and for one they hold no seat of (the server's row level security shows them nothing). */
  private readable(id: string, user: string): StoredDevices {
    const d = this.deviceOf(id);
    if (!d || !seatsOf(d.record, user).length) throw new OnlineError('notFound');
    return d;
  }

  /** A battle between devices that is still on (`cancelled` is refused as the function refuses it); undefined for any other battle. */
  private deviceOf(id: string): StoredDevices | undefined {
    const d = this.devices()[id];
    if (d?.cancelled) throw new OnlineError('invalid', 'cancelled');
    return d;
  }

  /** A battle between devices, as an order or an undo on it is refused (`kind`, as the function does). */
  private notDevices(id: string) {
    if (this.devices()[id]) throw new OnlineError('invalid', 'kind');
  }

  private me(): string {
    const p = signedIn(this.online);
    this.d.names[p.id] = p.name;
    return p.id;
  }

  private stored(id: string): StoredMatch {
    const m = this.d.matches[id];
    if (!m) throw new OnlineError('notFound');
    if (m.cancelled) throw new OnlineError('invalid', 'cancelled');
    return m;
  }

  /** A fresh invitation: the code goes to the creator, only its hash is kept (a code in use is drawn again, as the server does once). */
  private async invite(): Promise<{ code: string; hash: string }> {
    const used = new Set([...Object.values(this.d.matches).map((m) => m.record.inviteHash), ...Object.values(this.devices()).map((d) => d.record.inviteHash)]);
    for (let attempt = 0; attempt < 2; attempt++) {
      const code = drawCode(this.opts.random);
      const hash = await sha256Hex(code);
      if (!used.has(hash)) return { code, hash };
    }
    throw new OnlineError('invalid', 'busy');
  }

  /** The battle an invitation (a code as `checkMatchRequest` returns it) opens, whichever its kind. */
  private async byInvite(code: string): Promise<{ referee: StoredMatch } | { devices: StoredDevices }> {
    const hash = await sha256Hex(code);
    const referee = Object.values(this.d.matches).find((x) => x.record.inviteHash === hash);
    if (referee) return { referee };
    const devices = Object.values(this.devices()).find((x) => x.record.inviteHash === hash);
    if (!devices) throw new OnlineError('notFound');
    return { devices };
  }

  /** A battle's id in the UUID form the server's ids have (requests are checked against it). */
  private newId(): string {
    const n = (this.d.next++).toString(16).padStart(12, '0');
    return `00000000-0000-4000-8000-${n}`;
  }

  private summary(r: MatchRecord, user: string): MatchSummary {
    const deadline = this.d.matches[r.id]?.deadline ?? null;
    const seats = seatRows(r).map((s) => ({ ...s, name: s.user_id ? this.d.names[s.user_id] ?? null : null }));
    return matchSummary(matchRow(r, deadline), seats, user, r.seats[0]?.user);
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now();
  }

  /** Keeps a change: the record, the turn clock (as `matchCommit` sets the server's) and every seat's new steps. */
  private commit(id: string, u: MatchUpdate) {
    const before = this.d.matches[id];
    const m = before ?? { record: u.record, steps: u.record.seats.map(() => []) };
    m.deadline = matchDeadline(before?.record ?? null, u.record, this.now(), before?.deadline ?? null);
    m.record = u.record;
    for (const step of u.steps) {
      const list = m.steps[step.seat] ?? (m.steps[step.seat] = []);
      list.push(step);
      if (list.length > KEPT_STEPS) list.splice(0, list.length - KEPT_STEPS);
    }
    this.d.matches[id] = m;
    this.save();
  }

  /** `kept`: the teams a rematch takes from the battle it repeats, which the request's own `teams` (absent then) would give. */
  private async open(req: NewMatchRequest, user: string, kept?: number[]): Promise<{ match: MatchSummary; code: string }> {
    const checked = validOrThrow(checkMatchRequest({ op: 'create', ...req }));
    if (checked.op !== 'create') throw new OnlineError('invalid', 'op');
    let source: { mapId: string | null; map: MapDef } | null = checked.map ? { mapId: null, map: checked.map } : null;
    if (checked.mapId) {
      const published = await this.online.get(checked.mapId);
      if (!published) throw new OnlineError('notFound');
      source = { mapId: checked.mapId, map: validOrThrow(checkMatchMap(published.map)) };
    }
    if (!source) throw new OnlineError('invalid', 'map');
    const { code, hash } = await this.invite();
    const draw = { id: this.newId(), seed: this.opts.seed?.() ?? Math.floor(Math.random() * 2 ** 31), inviteHash: hash };
    const record = validOrThrow(createMatch(draw, user, source, checked.settings, checked.co, checked.tagCo ?? null, checked.teams ?? kept));
    this.commit(record.id, { record, steps: [], reply: null, notify: [] });
    return { match: this.summary(record, user), code };
  }

  create(req: NewMatchRequest) {
    return this.open(req, this.me());
  }

  async peek(code: string): Promise<MatchPreview> {
    const user = this.me();
    const checked = validOrThrow(checkMatchRequest({ op: 'peek', code }));
    if (checked.op !== 'peek') throw new OnlineError('invalid', 'op');
    const found = await this.byInvite(checked.code);
    if ('devices' in found) {
      if (found.devices.cancelled) throw new OnlineError('invalid', 'cancelled');
      const refused = devicesJoinRefusal(found.devices.record, user, { multiSeat: true });
      if (refused) throw new OnlineError('invalid', refused);
      return devicesPreview(found.devices.record, this.d.names[found.devices.creator] ?? null);
    }
    const { record, cancelled } = found.referee;
    if (cancelled) throw new OnlineError('invalid', 'cancelled');
    const refused = joinRefusal(record, user, { multiSeat: true });
    if (refused) throw new OnlineError('invalid', refused);
    const creator = record.seats[0]?.user;
    return matchPreview(record, creator ? this.d.names[creator] ?? null : null);
  }

  async join(code: string, co: string | null, tagCo?: string | null, fingerprint?: MapFingerprint): Promise<MatchSummary> {
    const user = this.me();
    const checked = validOrThrow(checkMatchRequest({ op: 'join', code, co, ...(tagCo !== undefined ? { tagCo } : {}), ...(fingerprint ? { fingerprint } : {}) }));
    if (checked.op !== 'join') throw new OnlineError('invalid', 'op');
    const found = await this.byInvite(checked.code);
    if ('devices' in found) {
      const { record, cancelled } = found.devices;
      if (cancelled) throw new OnlineError('invalid', 'cancelled');
      const u = validOrThrow(joinDevicesMatch(record, user, co, tagCo ?? null, checked.fingerprint, { multiSeat: true }));
      return this.deviceSummary(this.commitDevices(record.id, u), user);
    }
    const m = found.referee;
    if (m.cancelled) throw new OnlineError('invalid', 'cancelled');
    const u = validOrThrow(joinMatch(m.record, user, co, tagCo ?? null, { multiSeat: true }));
    this.commit(m.record.id, u);
    return this.summary(u.record, user);
  }

  /**
   * The turn clock, as the server's tick runs it every 15 minutes (docs/MATCHES.md § 5): every
   * overdue turn ends (`timeoutMatch`), each one once per call, as one tick would. Run before reading.
   */
  private runClock(): void {
    const now = this.now();
    for (const m of Object.values(this.d.matches)) {
      if (!m.deadline || Date.parse(m.deadline) > now) continue;
      const u = timeoutMatch(m.record);
      if (u.ok) this.commit(m.record.id, u.value);
    }
    for (const d of Object.values(this.devices())) {
      if (!d.deadline || Date.parse(d.deadline) > now) continue;
      const u = timeoutDevices(d.record);
      if (u.ok) this.commitDevices(d.record.id, u.value);
    }
  }

  async list(): Promise<MatchSummary[]> {
    this.runClock();
    const user = this.me();
    return sortMatches([
      ...Object.values(this.d.matches)
        .filter((m) => !m.cancelled && seatsOf(m.record, user).length)
        .map((m) => this.summary(m.record, user)),
      ...Object.values(this.devices())
        .filter((d) => !d.cancelled && seatsOf(d.record, user).length)
        .map((d) => this.deviceSummary(d, user)),
    ]);
  }

  /** The seat this device shows: the one whose turn it is when the player holds it, else their first. */
  private seatFor(r: MatchRecord, user: string): Seat {
    const held = seatsOf(r, user);
    const seat = r.state && held.includes(r.state.current) ? r.state.current : held[0];
    if (seat === undefined) throw new OnlineError('notOwner', 'notParticipant');
    return seat;
  }

  async view(match: string, sinceSeq?: number) {
    this.runClock();
    const user = this.me();
    const m = this.stored(match);
    const seat = this.seatFor(m.record, user);
    if (!m.record.state) throw new OnlineError('invalid', 'notStarted');
    const view = matchView(m.record.state, matchRules(m.record), seat, m.record.seq, publicMap(m.record.setup.map));
    return { view, steps: stepsSince(m.steps[seat] ?? [], sinceSeq) };
  }

  private async order(match: string, req: { op: 'act'; seq: number; action: Action } | { op: 'undo'; seq: number }): Promise<MatchStep> {
    const user = this.me();
    this.notDevices(match);
    const m = this.stored(match);
    const u = validOrThrow(playMatch(m.record, user, { ...req, match }));
    this.commit(match, u);
    if (!u.reply) throw new OnlineError('server');
    return u.reply;
  }

  act(match: string, seq: number, action: Action) {
    return this.order(match, { op: 'act', seq, action });
  }

  undo(match: string, seq: number) {
    return this.order(match, { op: 'undo', seq });
  }

  async resign(match: string): Promise<void> {
    const user = this.me();
    const d = this.deviceOf(match);
    if (d) {
      this.commitDevices(match, validOrThrow(resignDevices(d.record, user)));
      return;
    }
    const m = this.stored(match);
    this.commit(match, validOrThrow(playMatch(m.record, user, { op: 'resign', match })));
  }

  /**
   * The creator cancels a battle that has not started, a joined player takes their seat back
   * (`planWithdrawal` makes the refusals the function makes). Whoever the profile, any seat they hold goes.
   */
  private withdraw(op: Withdrawal, match: string): void {
    const user = this.me();
    const d = this.devices()[match];
    const battle = d ?? this.d.matches[match];
    if (!battle) throw new OnlineError('notFound');
    const creator = d ? d.creator : battle.record.seats[0]?.user ?? null;
    const started = d ? d.record.progress !== null : !!this.d.matches[match]?.record.state;
    const plan = validOrThrow(planWithdrawal(op, battle.record, { creator, started, cancelled: !!battle.cancelled }, user));
    if (plan.done) return;
    if (op === 'cancel') battle.cancelled = true;
    else battle.record.seats = withoutSeats(battle.record.seats, plan.seats);
    this.save();
  }

  async cancel(match: string): Promise<void> {
    this.withdraw('cancel', match);
  }

  async leave(match: string): Promise<void> {
    this.withdraw('leave', match);
  }

  async rematch(match: string) {
    const user = this.me();
    const d = this.deviceOf(match);
    if (d) return this.rematchDevices(d, user);
    const r = this.stored(match).record;
    if (!seatsOf(r, user).length) throw new OnlineError('notOwner', 'notParticipant');
    const { mapId, setup } = r;
    const seat = r.seats[this.seatFor(r, user)];
    const req = { settings: setup.settings, co: seat?.co ?? null, tagCo: seat?.tagCo ?? null };
    return this.open(mapId ? { ...req, mapId } : { ...req, map: setup.map }, user, teamsOf(setup.map));
  }

  private deviceSummary(d: StoredDevices, user: string): MatchSummary {
    const seats = deviceSeatRows(d.record).map((s) => ({ ...s, name: s.user_id ? this.d.names[s.user_id] ?? null : null }));
    return matchSummary(deviceMatchRow(d.record, d.deadline), seats, user, d.creator);
  }

  /** Keeps a change of a battle between devices: the record, the log entry it wrote and the turn clock (as `devicesCommit` sets the server's). */
  private commitDevices(id: string, u: Pick<DeviceUpdate, 'record' | 'entry'>, creator?: string): StoredDevices {
    const before = this.devices()[id];
    const maker = before?.creator ?? creator;
    if (maker === undefined) throw new OnlineError('server');
    const deadline = devicesDeadline(before?.record ?? null, u.record, u.entry, this.now(), before?.deadline ?? null);
    const log = before?.log ?? [];
    const kept = { record: u.record, log: u.entry ? [...log, u.entry] : log, creator: maker, deadline };
    this.devices()[id] = kept;
    this.save();
    return kept;
  }

  /** The map a battle between devices is played on, as the server keeps it: a ROM's fingerprint, a published map loaded and checked, or the player's own map. */
  private async deviceSource(source: NewDevicesMatchRequest['source']): Promise<DeviceRecordSource> {
    if ('rom' in source) return { rom: source.rom };
    if ('map' in source) return { mapId: null, map: source.map };
    const published = await this.online.get(source.mapId);
    if (!published) throw new OnlineError('notFound');
    return { mapId: source.mapId, map: validOrThrow(checkMatchMap(published.map)) };
  }

  private async openDevices(req: NewDevicesMatchRequest, user: string): Promise<{ match: MatchSummary; code: string }> {
    const checked = validOrThrow(checkMatchRequest({ op: 'createDevices', ...req }));
    if (checked.op !== 'createDevices') throw new OnlineError('invalid', 'op');
    const source = await this.deviceSource(checked.source);
    const { code, hash } = await this.invite();
    const draw = { id: this.newId(), seed: this.opts.seed?.() ?? Math.floor(Math.random() * 2 ** 31), inviteHash: hash };
    const record = validOrThrow(createDevicesMatch(draw, user, source, checked.plan, checked.seat, checked.settings, checked.base, checked.armies, checked.co, checked.tagCo ?? null));
    return { match: this.deviceSummary(this.commitDevices(record.id, { record, entry: null }, user), user), code };
  }

  createDevices(req: NewDevicesMatchRequest) {
    return this.openDevices(req, this.me());
  }

  async devicesLog(match: string, sinceSeq?: number): Promise<DevicesLog> {
    this.runClock();
    const { record, log } = this.readable(match, this.me());
    const { setup, seats, progress, seq } = record;
    return structuredClone({ setup, seats, progress, seq, entries: log.filter((e) => e.seq > (sinceSeq ?? 0)) });
  }

  async sendTurn(match: string, seq: number, turns: DeviceTurn[], ended: MatchOutcome | null): Promise<DeviceReply> {
    const user = this.me();
    const checked = validOrThrow(checkMatchRequest({ op: 'turn', match, seq, turns, ended }));
    if (checked.op !== 'turn') throw new OnlineError('invalid', 'op');
    if (this.d.matches[match]) throw new OnlineError('invalid', 'kind');
    const d = this.devices()[match];
    if (!d) throw new OnlineError('notFound');
    const u = validOrThrow(submitDevicesTurn(d.record, user, checked));
    this.commitDevices(match, u);
    if (!u.reply) throw new OnlineError('server');
    return structuredClone(u.reply);
  }

  /** The same source, plan, settings and armies again, the player in the first seat they held, the others invited anew (as the function does). */
  private async rematchDevices(d: StoredDevices, user: string) {
    const [seat] = seatsOf(d.record, user);
    if (seat === undefined) throw new OnlineError('notOwner', 'notParticipant');
    const { source, plan, settings, base, armies } = d.record.setup;
    const mine = d.record.seats[seat];
    const req = { plan, seat, settings, base, co: mine?.co ?? null, tagCo: mine?.tagCo ?? null };
    if ('rom' in source) return this.openDevices({ ...req, source: { rom: source.rom }, armies }, user);
    return this.openDevices({ ...req, source: source.mapId ? { mapId: source.mapId } : { map: source.map } }, user);
  }
}
