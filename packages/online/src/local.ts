import { bugFixesFit, normaliseBugFixes, type BugFixes, type MapDef } from '@awm/engine';
import { AI_REVISION, type AiLevel } from '@awm/ai';
import { checkClaim, refusal, type RunClaim } from './claims.js';
import { checkChallengeStart, isShown, listChallenges, newChallenge } from './local-daily.js';
import { mapBoard, missionBoard } from './local-boards.js';
import type { LocalData, LocalStorageLike, StoredGame, StoredMap, StoredMissionRun, StoredRun } from './local-data.js';
import { checkDeviceQuota, deviceDate, deviceRunOf, keepOldRecords } from './local-device.js';
import { cleanName, isEmail, MAX_REPORT, OnlineError, ratingScore, signedIn, validOrThrow, type OnlineService } from './service.js';
import { verifyMissionRun, type DeviceMissionRun, type MissionBoardQuery, type MissionLeaderboardEntry, type MissionRunResult, type MissionRunSubmission, type MissionRunTicket, type OldRecord } from './mission-runs.js';
import { checkMissionContent, missionHash } from './missions.js';
import { RULES_REVISION } from './rules-revision.js';
import { checkCloudSave, type CloudSave } from './saves.js';
import { checkPublish, cleanMeta, verifyRun } from './validate.js';
import { RATING_KEYS, type ChallengeQuery, type ChallengeSummary, type DeviceRun, type LeaderboardEntry, type MapMeta, type MapQuery, type MapSummary, type Profile, type PublishedMap, type Rating, type RunResult, type RunSubmission, type RunTicket } from './types.js';

export type { LocalData, LocalStorageLike } from './local-data.js';

const empty = (): LocalData => ({ profiles: {}, current: null, maps: {}, ratings: {}, runs: {}, reports: [], next: 1 });

/**
 * The online service without a server: same checks and rankings, but maps,
 * marks and scores stay on this device. Any code signs in (there is no e-mail).
 */
export class LocalService implements OnlineService {
  readonly remote = false;
  private d: LocalData;
  private listeners = new Set<(p: Profile | null) => void>();

  constructor(
    private storage?: LocalStorageLike,
    private opts: { now?: () => Date; seed?: () => number } = {},
  ) {
    this.d = storage?.load() ?? empty();
  }

  private date() {
    return this.opts.now?.() ?? new Date();
  }
  private now() {
    return this.date().toISOString();
  }
  /** The map of this id, unless it is a challenge not open yet (hidden by the server's rules). */
  private shown(id: string): StoredMap | undefined {
    const m = this.d.maps[id];
    return m && isShown(m, this.date()) ? m : undefined;
  }
  private id(prefix: string) {
    return `${prefix}${this.d.next++}`;
  }
  private save() {
    this.storage?.save(this.d);
  }
  private me(): Profile {
    return signedIn(this);
  }
  /** A ranked game's seed: the server draws it; here, the injected generator or Math.random. */
  private newSeed(): number {
    return this.opts.seed?.() ?? Math.floor(Math.random() * 2 ** 31);
  }
  /** The run a submission finishes, as the server's functions accept it: the player's own, still open, from rules this side knows. */
  private openRun<R extends StoredGame>(runs: Record<string, R> | undefined, sub: { runId: string; rules?: number }): R {
    const me = this.me();
    // A newer client than the server: the run stays as it is, to be sent again.
    if ((sub.rules ?? 0) > RULES_REVISION) throw new OnlineError('invalid', 'serverOlder');
    const run = runs?.[sub.runId];
    if (!run || run.user !== me.id) throw new OnlineError('notFound');
    if (run.status !== 'started') throw new OnlineError('invalid', 'submitted');
    return run;
  }
  /**
   * A submitted game the checks refused: it cannot be sent again. Refused because the rules changed since it
   * was started (`refusal`), its claimed result is kept as not verified.
   */
  private refuse(run: StoredGame, reason: string, sub: { rules?: number; timeMs: number }, claim: RunClaim | null): { ok: false; reason: string } {
    if (claim && refusal(reason, sub.rules, claim) === 'unverified') {
      Object.assign(run, { status: 'unverified', claim, timeMs: playedTime(sub.timeMs), at: this.now() });
      this.save();
      return { ok: false, reason: 'unverified' };
    }
    run.status = 'rejected';
    this.save();
    return { ok: false, reason };
  }
  private emit() {
    const p = this.user();
    for (const cb of this.listeners) cb(p);
  }

  user(): Profile | null {
    const p = this.d.current ? this.d.profiles[this.d.current] : undefined;
    return p ? { id: p.id, name: p.name } : null;
  }
  onUserChange(cb: (p: Profile | null) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  async requestCode(email: string): Promise<void> {
    if (!isEmail(email)) throw new OnlineError('invalid', 'email');
  }
  async verifyCode(email: string, code: string): Promise<Profile> {
    const e = email.trim().toLowerCase();
    if (!code.trim()) throw new OnlineError('badCode');
    let p = Object.values(this.d.profiles).find((x) => x.email === e);
    if (!p) {
      p = { id: this.id('u'), email: e, name: cleanName(email.trim().split('@')[0]!) ?? `Player ${this.d.next}` };
      this.d.profiles[p.id] = p;
    }
    this.d.current = p.id;
    this.save();
    this.emit();
    return { id: p.id, name: p.name };
  }
  async signOut(): Promise<void> {
    this.d.current = null;
    this.save();
    this.emit();
  }
  async rename(name: string): Promise<Profile> {
    const me = this.me();
    const n = cleanName(name);
    if (!n) throw new OnlineError('invalid', 'name');
    this.d.profiles[me.id]!.name = n;
    this.save();
    this.emit();
    return { id: me.id, name: n };
  }
  async deleteAccount(): Promise<void> {
    const me = this.me();
    const d = this.d;
    // As the server's delete_account: the player's own rows go, their maps stay with no author.
    for (const marks of Object.values(d.ratings)) delete marks[me.id];
    d.reports = d.reports.filter((r) => r.user !== me.id);
    if (d.saves) delete d.saves[me.id];
    dropWhere(d.runs, (r) => r.user === me.id);
    dropWhere(d.missionRuns, (r) => r.user === me.id);
    if (d.oldRecords) delete d.oldRecords[me.id];
    for (const m of Object.values(d.maps)) if (m.owner === me.id) m.owner = null;
    delete d.profiles[me.id];
    d.current = null;
    this.save();
    this.emit();
  }

  private summary(m: StoredMap): MapSummary {
    const marks = Object.values(this.d.ratings[m.id] ?? {});
    const averages = Object.fromEntries(
      RATING_KEYS.map((k) => {
        const v = marks.map((r) => r[k]).filter((x): x is number => typeof x === 'number');
        return [k, v.length ? v.reduce((a, b) => a + b, 0) / v.length : null];
      }),
    ) as MapSummary['averages'];
    const players = new Set(Object.values(this.d.runs).filter((r) => r.mapId === m.id && r.status === 'verified').map((r) => r.user));
    return {
      id: m.id,
      owner: m.owner === null ? null : { id: m.owner, name: this.d.profiles[m.owner]?.name ?? '?' },
      name: m.map.name,
      description: m.meta.description,
      tags: m.meta.tags,
      base: m.map.rules.base,
      custom: !!m.map.rules.custom,
      width: m.map.width,
      height: m.map.height,
      players: m.map.players.length,
      version: m.version,
      createdAt: m.createdAt,
      updatedAt: m.updatedAt,
      plays: players.size,
      ratings: marks.length,
      averages,
      ...(m.dailyOn ? { dailyOn: m.dailyOn } : {}),
    };
  }

  async publish(map: MapDef, meta: MapMeta, id?: string): Promise<MapSummary> {
    const me = this.me();
    const checked = validOrThrow(checkPublish(map));
    const now = this.now();
    let m: StoredMap;
    if (id) {
      const old = this.shown(id);
      if (!old) throw new OnlineError('notFound');
      if (old.owner !== me.id) throw new OnlineError('notOwner');
      m = { ...old, map: checked, meta: cleanMeta(meta), version: old.version + 1, updatedAt: now };
    } else {
      m = { id: this.id('m'), owner: me.id, map: checked, meta: cleanMeta(meta), version: 1, createdAt: now, updatedAt: now };
    }
    this.d.maps[m.id] = m;
    this.save();
    return this.summary(m);
  }
  async unpublish(id: string): Promise<void> {
    const me = this.me();
    const m = this.shown(id);
    if (!m) throw new OnlineError('notFound');
    if (m.owner !== me.id) throw new OnlineError('notOwner');
    delete this.d.maps[id];
    delete this.d.ratings[id];
    this.save();
  }
  async search(q: MapQuery): Promise<MapSummary[]> {
    const words = (q.text ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    let list = Object.values(this.d.maps)
      .filter((m) => !m.dailyOn)
      .map((m) => this.summary(m))
      .filter((s) => {
        if (q.base && s.base !== q.base) return false;
        if (q.players && s.players !== q.players) return false;
        if (q.custom !== undefined && s.custom !== q.custom) return false;
        if (q.owner && s.owner?.id !== q.owner) return false;
        const hay = `${s.name} ${s.description} ${s.tags.join(' ')} ${s.owner?.name ?? ''}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      });
    const sort = q.sort ?? 'top';
    list = list.sort((a, b) =>
      sort === 'new' ? b.createdAt.localeCompare(a.createdAt) : sort === 'plays' ? b.plays - a.plays : ratingScore(b) - ratingScore(a) || b.createdAt.localeCompare(a.createdAt),
    );
    const offset = q.offset ?? 0;
    return list.slice(offset, offset + Math.min(q.limit ?? 20, 50));
  }
  async get(id: string): Promise<PublishedMap | null> {
    const m = this.shown(id);
    return m ? { ...this.summary(m), map: structuredClone(m.map) } : null;
  }
  async challenges(q: ChallengeQuery = {}): Promise<ChallengeSummary[]> {
    return listChallenges(this.d, this.user()?.id, this.date(), (m) => this.summary(m), q);
  }
  /**
   * Keeps a challenge on this device, as `scripts/daily-stock.ts` stocks the server (tests and development:
   * not part of the service). One per day; it shows from its opening on.
   */
  putChallenge(day: string, map: MapDef): MapSummary {
    const m = newChallenge(this.d.maps, this.id('m'), day, map, this.now());
    this.d.maps[m.id] = m;
    this.save();
    return this.summary(m);
  }
  async rate(id: string, rating: Rating): Promise<void> {
    const me = this.me();
    const m = this.shown(id);
    if (!m) throw new OnlineError('notFound');
    if (m.owner === me.id) throw new OnlineError('invalid', 'ownMap');
    const clean: Rating = {};
    for (const k of RATING_KEYS) {
      const v = rating[k];
      if (v === undefined) continue;
      if (!Number.isInteger(v) || v < 1 || v > 5) throw new OnlineError('invalid', 'rating');
      clean[k] = v;
    }
    if (!Object.keys(clean).length) throw new OnlineError('invalid', 'rating');
    (this.d.ratings[id] ??= {})[me.id] = clean;
    this.save();
  }
  async myRating(id: string): Promise<Rating | null> {
    const me = this.user();
    return (me && this.d.ratings[id]?.[me.id]) || null;
  }
  async report(id: string, reason: string): Promise<void> {
    const me = this.me();
    if (!this.shown(id)) throw new OnlineError('notFound');
    // One report per person and map, as on the server (a second one is ignored).
    if (this.d.reports.some((r) => r.map === id && r.user === me.id)) return;
    this.d.reports.push({ map: id, user: me.id, reason: reason.slice(0, MAX_REPORT) });
    this.save();
  }

  async startRun(mapId: string, level: AiLevel, wanted?: BugFixes): Promise<RunTicket> {
    const me = this.me();
    const m = this.shown(mapId);
    if (!m) throw new OnlineError('notFound');
    const fixBugs = startedFixes(wanted);
    checkChallengeStart(m, fixBugs);
    const run: StoredRun = { runId: this.id('r'), mapId, version: m.version, seed: this.newSeed(), level, aiRevision: AI_REVISION, ...(fixBugs ? { fixBugs } : {}), user: me.id, status: 'started' };
    this.d.runs[run.runId] = run;
    this.save();
    return runTicketOf(run);
  }
  /** The fields of a run registered now for a game the device already played. */
  private deviceMark(g: { key: string; playedAt: string }) {
    const now = this.now();
    return { deviceKey: g.key, registeredAt: now, playedAt: deviceDate(g.playedAt, now) };
  }
  async startDeviceRun(g: DeviceRun): Promise<RunTicket> {
    const me = this.me();
    const kept = deviceRunOf(this.d.runs, me.id, g.key);
    if (kept) return runTicketOf(kept);
    const m = this.shown(g.mapId);
    if (!m) throw new OnlineError('notFound');
    if (m.version !== g.version) throw new OnlineError('invalid', 'version');
    const fixBugs = startedFixes(g.fixBugs);
    checkChallengeStart(m, fixBugs);
    checkDeviceQuota(this.d.runs, me.id, this.now());
    const { mapId, version, seed, level, aiRevision } = g;
    const run: StoredRun = { runId: this.id('r'), mapId, version, seed, level, aiRevision, ...(fixBugs ? { fixBugs } : {}), user: me.id, status: 'started', ...this.deviceMark(g) };
    this.d.runs[run.runId] = run;
    this.save();
    return runTicketOf(run);
  }
  async submitRun(sub: RunSubmission): Promise<RunResult> {
    const run = this.openRun(this.d.runs, sub);
    const claim = givenClaim(sub.claim);
    const m = this.d.maps[run.mapId];
    if (!m || m.version !== run.version) return this.refuse(run, 'version', sub, claim);
    // Runs stored before AI revisions existed were played against revision 0.
    const r = verifyRun(run.mapId, m.map, run.seed, run.level, run.aiRevision ?? 0, sub, { fixBugs: run.fixBugs, challenge: !!m.dailyOn });
    if (!r.ok) return this.refuse(run, r.reason, sub, claim);
    Object.assign(run, { status: 'verified', score: r.value, timeMs: playedTime(sub.timeMs), at: this.now() });
    this.save();
    const board = await this.leaderboard(run.mapId, run.level, 1000, !!run.fixBugs);
    const rank = r.value.won ? board.find((e) => e.player.id === run.user)?.rank ?? null : null;
    return { ok: true, score: r.value, rank };
  }
  async leaderboard(mapId: string, level: AiLevel, limit = 50, fixBugs = false): Promise<LeaderboardEntry[]> {
    return this.shown(mapId) ? mapBoard(this.d, mapId, level, limit, fixBugs) : [];
  }

  async startMissionRun(missionId: string, level: AiLevel, wanted?: BugFixes): Promise<MissionRunTicket> {
    const me = this.me();
    const fixBugs = startedFixes(wanted);
    const run: StoredMissionRun = { runId: this.id('q'), missionId, seed: this.newSeed(), level, aiRevision: AI_REVISION, ...(fixBugs ? { fixBugs } : {}), user: me.id, status: 'started' };
    (this.d.missionRuns ??= {})[run.runId] = run;
    this.save();
    return missionTicketOf(run);
  }
  async startDeviceMissionRun(g: DeviceMissionRun): Promise<MissionRunTicket> {
    const me = this.me();
    const runs = (this.d.missionRuns ??= {});
    const kept = deviceRunOf(runs, me.id, g.key);
    if (kept) return missionTicketOf(kept);
    const fixBugs = startedFixes(g.fixBugs);
    checkDeviceQuota(runs, me.id, this.now());
    const { missionId, seed, level, aiRevision } = g;
    const run: StoredMissionRun = { runId: this.id('q'), missionId, seed, level, aiRevision, ...(fixBugs ? { fixBugs } : {}), user: me.id, status: 'started', ...this.deviceMark(g) };
    runs[run.runId] = run;
    this.save();
    return missionTicketOf(run);
  }
  async submitMissionRun(sub: MissionRunSubmission): Promise<MissionRunResult> {
    const run = this.openRun(this.d.missionRuns, sub);
    const mission = checkMissionContent(sub.mission, run.missionId);
    if (!mission.ok) throw new OnlineError('invalid', `mission.${mission.reason}`);
    const claim = givenClaim(sub.claim);
    const r = verifyMissionRun(mission.value, run.seed, run.level, run.aiRevision, sub, { fixBugs: run.fixBugs });
    if (!r.ok) return this.refuse(run, r.reason, sub, claim);
    Object.assign(run, { status: 'verified', hash: await missionHash(mission.value), score: r.value, timeMs: playedTime(sub.timeMs), at: this.now() });
    this.save();
    const board = r.value.won ? await this.missionLeaderboard(run.missionId, run.level, { limit: 100, mapHash: run.hash, fixBugs: !!run.fixBugs }) : [];
    return { ok: true, score: r.value, position: board.find((e) => e.player.id === run.user)?.position ?? null };
  }
  async missionLeaderboard(missionId: string, level: AiLevel, query: MissionBoardQuery = {}): Promise<MissionLeaderboardEntry[]> {
    const me = this.user()?.id;
    const limit = query.limit ?? 20;
    return missionBoard(this.d, missionId, level, query).filter((e) => e.position <= limit || e.player.id === me);
  }
  async sendOldRecords(records: OldRecord[]): Promise<void> {
    const me = this.me();
    keepOldRecords(((this.d.oldRecords ??= {})[me.id] ??= {}), records, this.now());
    this.save();
  }

  async listSaves(): Promise<CloudSave[]> {
    const me = this.me();
    return Object.values(this.d.saves?.[me.id] ?? {}).map((s) => structuredClone(s));
  }
  async putSave(save: CloudSave): Promise<CloudSave | null> {
    const me = this.me();
    const checked = validOrThrow(checkCloudSave(save));
    const mine = ((this.d.saves ??= {})[me.id] ??= {});
    const old = mine[checked.slot];
    // As the table's trigger: an older or equal revision is skipped.
    if (old && old.revision >= checked.revision) return null;
    const stored = { ...structuredClone(checked), updatedAt: this.now() };
    mine[stored.slot] = stored;
    this.save();
    return structuredClone(stored);
  }

  async sendProblemReport(_text: string, _document: object): Promise<string> {
    // No server to send to: nothing is kept here, the player keeps the report's file instead.
    throw new OnlineError('invalid', 'noServer');
  }
}

/** Removes the entries of `rec` that `drop` picks. */
function dropWhere<T>(rec: Record<string, T> | undefined, drop: (v: T) => boolean): void {
  if (!rec) return;
  for (const [k, v] of Object.entries(rec)) if (drop(v)) delete rec[k];
}

/** The fixes a new run keeps, as the server's start functions (`run_bug_fixes`): known ones only, each once, in the table's order. */
function startedFixes(fixBugs: BugFixes | undefined): BugFixes | undefined {
  if (!bugFixesFit(fixBugs)) throw new OnlineError('invalid', 'bugFixes');
  return normaliseBugFixes(fixBugs);
}

/** The ticket handed back for a stored run (what the server's start functions answer). */
function runTicketOf({ runId, mapId, version, seed, level, aiRevision, fixBugs }: StoredRun): RunTicket {
  return { runId, mapId, version, seed, level, aiRevision, ...(fixBugs ? { fixBugs } : {}) };
}
function missionTicketOf({ runId, missionId, seed, level, aiRevision, fixBugs }: StoredMissionRun): MissionRunTicket {
  return { runId, missionId, seed, level, aiRevision, ...(fixBugs ? { fixBugs } : {}) };
}

/** The claim sent with a game, checked as the server does before keeping anything (none: null). */
function givenClaim(sent: unknown): RunClaim | null {
  if (sent === undefined || sent === null) return null;
  const claim = checkClaim(sent);
  if (!claim) throw new OnlineError('invalid', 'claim');
  return claim;
}

/** The time the device measured, as stored (a whole number of ms, 0 when missing or negative). */
const playedTime = (ms: number) => Math.max(0, Math.round(ms) || 0);
