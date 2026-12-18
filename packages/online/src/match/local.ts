import type { Action, MapDef } from '@awm/engine';
import { sha256Hex } from '../missions.js';
import { OnlineError, signedIn, validOrThrow, type OnlineService } from '../service.js';
import { drawCode } from './code.js';
import { matchRules, createMatch, joinMatch, joinRefusal, matchPreview, seatsOf } from './lobby.js';
import { KEPT_STEPS, matchDeadline, matchRow, matchSummary, seatRows, stepsSince } from './rows.js';
import { checkMatchMap } from './maps.js';
import { checkMatchRequest } from './setup.js';
import { playMatch, timeoutMatch } from './turn.js';
import { matchView, publicMap } from './view.js';
import { sortMatches, type MatchService, type MatchSummary, type NewMatchRequest } from './service.js';
import type { MatchPreview, MatchRecord, MatchStep, MatchUpdate, Seat } from './types.js';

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
}

/** Everything `LocalMatches` keeps (plain JSON). */
export interface LocalMatchData {
  matches: Record<string, StoredMatch>;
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

  private me(): string {
    const p = signedIn(this.online);
    this.d.names[p.id] = p.name;
    return p.id;
  }

  private stored(id: string): StoredMatch {
    const m = this.d.matches[id];
    if (!m) throw new OnlineError('notFound');
    return m;
  }

  /** A fresh invitation: the code goes to the creator, only its hash is kept (a code in use is drawn again, as the server does once). */
  private async invite(): Promise<{ code: string; hash: string }> {
    const used = new Set(Object.values(this.d.matches).map((m) => m.record.inviteHash));
    for (let attempt = 0; attempt < 2; attempt++) {
      const code = drawCode(this.opts.random);
      const hash = await sha256Hex(code);
      if (!used.has(hash)) return { code, hash };
    }
    throw new OnlineError('invalid', 'busy');
  }

  /** The battle an invitation (a code as `checkMatchRequest` returns it) opens. */
  private async byInvite(code: string): Promise<StoredMatch> {
    const hash = await sha256Hex(code);
    const m = Object.values(this.d.matches).find((x) => x.record.inviteHash === hash);
    if (!m) throw new OnlineError('notFound');
    return m;
  }

  /** A battle's id in the UUID form the server's ids have (requests are checked against it). */
  private newId(): string {
    const n = (this.d.next++).toString(16).padStart(12, '0');
    return `00000000-0000-4000-8000-${n}`;
  }

  private summary(r: MatchRecord, user: string): MatchSummary {
    const deadline = this.d.matches[r.id]?.deadline ?? null;
    const seats = seatRows(r).map((s) => ({ ...s, name: s.user_id ? this.d.names[s.user_id] ?? null : null }));
    return matchSummary(matchRow(r, deadline), seats, user);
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

  private async open(req: NewMatchRequest, user: string): Promise<{ match: MatchSummary; code: string }> {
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
    const record = validOrThrow(createMatch(draw, user, source, checked.settings, checked.co, checked.tagCo ?? null));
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
    const { record } = await this.byInvite(checked.code);
    const refused = joinRefusal(record, user, { multiSeat: true });
    if (refused) throw new OnlineError('invalid', refused);
    const creator = record.seats[0]?.user;
    return matchPreview(record, creator ? this.d.names[creator] ?? null : null);
  }

  async join(code: string, co: string | null, tagCo?: string | null): Promise<MatchSummary> {
    const user = this.me();
    const checked = validOrThrow(checkMatchRequest({ op: 'join', code, co, ...(tagCo !== undefined ? { tagCo } : {}) }));
    if (checked.op !== 'join') throw new OnlineError('invalid', 'op');
    const m = await this.byInvite(checked.code);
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
  }

  async list(): Promise<MatchSummary[]> {
    this.runClock();
    const user = this.me();
    return sortMatches(
      Object.values(this.d.matches)
        .filter((m) => seatsOf(m.record, user).length)
        .map((m) => this.summary(m.record, user)),
    );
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
    const m = this.stored(match);
    this.commit(match, validOrThrow(playMatch(m.record, user, { op: 'resign', match })));
  }

  async rematch(match: string) {
    const user = this.me();
    const r = this.stored(match).record;
    if (!seatsOf(r, user).length) throw new OnlineError('notOwner', 'notParticipant');
    const { mapId, setup } = r;
    const seat = r.seats[this.seatFor(r, user)];
    const req = { settings: setup.settings, co: seat?.co ?? null, tagCo: seat?.tagCo ?? null };
    return this.open(mapId ? { ...req, mapId } : { ...req, map: setup.map }, user);
  }
}
