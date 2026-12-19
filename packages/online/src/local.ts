import type { MapDef } from '@awm/engine';
import { AI_REVISION, type AiLevel } from '@awm/ai';
import { cleanName, compareRuns, isEmail, MAX_REPORT, OnlineError, ratingScore, signedIn, validOrThrow, type OnlineService } from './service.js';
import { compareMissionResults, verifyMissionRun, type MissionBoardQuery, type MissionLeaderboardEntry, type MissionRunResult, type MissionRunScore, type MissionRunSubmission, type MissionRunTicket } from './mission-runs.js';
import { checkMissionContent, missionHash } from './missions.js';
import { checkCloudSave, type CloudSave } from './saves.js';
import { checkPublish, cleanMeta, verifyRun } from './validate.js';
import { RATING_KEYS, type LeaderboardEntry, type MapMeta, type MapQuery, type MapSummary, type Profile, type PublishedMap, type Rating, type RunResult, type RunScore, type RunSubmission, type RunTicket } from './types.js';

interface StoredMap {
  id: string;
  /** null once the author deleted their account (the map stays, with no author). */
  owner: string | null;
  meta: MapMeta;
  map: MapDef;
  version: number;
  createdAt: string;
  updatedAt: string;
}
interface StoredRun extends RunTicket {
  user: string;
  status: 'started' | 'verified' | 'rejected';
  score?: RunScore;
  timeMs?: number;
  at?: string;
}

interface StoredMissionRun extends MissionRunTicket {
  user: string;
  status: 'started' | 'verified' | 'rejected';
  /** `missionHash` of the mission it was played on. */
  hash?: string;
  score?: MissionRunScore;
  timeMs?: number;
  at?: string;
}

/** Everything a `LocalService` keeps (plain JSON, to save wherever suits). */
export interface LocalData {
  profiles: Record<string, Profile & { email: string }>;
  current: string | null;
  maps: Record<string, StoredMap>;
  ratings: Record<string, Record<string, Rating>>;
  runs: Record<string, StoredRun>;
  reports: { map: string; user: string; reason: string }[];
  next: number;
  /** Leaderboard games on the ROMs' missions (absent in data kept before they existed). */
  missionRuns?: Record<string, StoredMissionRun>;
  /** Cloud saves per user id, then per slot (absent in data kept before cloud saves). */
  saves?: Record<string, Partial<Record<CloudSave['slot'], CloudSave>>>;
}

export interface LocalStorageLike {
  load(): LocalData | null;
  save(d: LocalData): void;
}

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

  private now() {
    return (this.opts.now?.() ?? new Date()).toISOString();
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
  /** A submitted game the checks refused: it cannot be sent again. */
  private reject(run: { status: StoredRun['status'] }, reason: string): { ok: false; reason: string } {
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
    };
  }

  async publish(map: MapDef, meta: MapMeta, id?: string): Promise<MapSummary> {
    const me = this.me();
    const checked = validOrThrow(checkPublish(map));
    const now = this.now();
    let m: StoredMap;
    if (id) {
      const old = this.d.maps[id];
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
    const m = this.d.maps[id];
    if (!m) throw new OnlineError('notFound');
    if (m.owner !== me.id) throw new OnlineError('notOwner');
    delete this.d.maps[id];
    delete this.d.ratings[id];
    this.save();
  }
  async search(q: MapQuery): Promise<MapSummary[]> {
    const words = (q.text ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    let list = Object.values(this.d.maps)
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
    const m = this.d.maps[id];
    return m ? { ...this.summary(m), map: structuredClone(m.map) } : null;
  }
  async rate(id: string, rating: Rating): Promise<void> {
    const me = this.me();
    const m = this.d.maps[id];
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
    if (!this.d.maps[id]) throw new OnlineError('notFound');
    // One report per person and map, as on the server (a second one is ignored).
    if (this.d.reports.some((r) => r.map === id && r.user === me.id)) return;
    this.d.reports.push({ map: id, user: me.id, reason: reason.slice(0, MAX_REPORT) });
    this.save();
  }

  async startRun(mapId: string, level: AiLevel, fixBugs = false): Promise<RunTicket> {
    const me = this.me();
    const m = this.d.maps[mapId];
    if (!m) throw new OnlineError('notFound');
    const run: StoredRun = { runId: this.id('r'), mapId, version: m.version, seed: this.newSeed(), level, aiRevision: AI_REVISION, ...(fixBugs ? { fixBugs } : {}), user: me.id, status: 'started' };
    this.d.runs[run.runId] = run;
    this.save();
    return ticketOf(run);
  }
  async submitRun(sub: RunSubmission): Promise<RunResult> {
    const me = this.me();
    const run = this.d.runs[sub.runId];
    if (!run || run.user !== me.id) throw new OnlineError('notFound');
    if (run.status !== 'started') throw new OnlineError('invalid', 'submitted');
    const m = this.d.maps[run.mapId];
    if (!m || m.version !== run.version) return this.reject(run, 'version');
    // Runs stored before AI revisions existed were played against revision 0.
    const r = verifyRun(run.mapId, m.map, run.seed, run.level, run.aiRevision ?? 0, sub, { fixBugs: run.fixBugs });
    if (!r.ok) return this.reject(run, r.reason);
    Object.assign(run, { status: 'verified', score: r.value, timeMs: playedTime(sub.timeMs), at: this.now() });
    this.save();
    const board = await this.leaderboard(run.mapId, run.level, 1000, run.fixBugs);
    const rank = r.value.won ? board.find((e) => e.player.id === me.id)?.rank ?? null : null;
    return { ok: true, score: r.value, rank };
  }
  async leaderboard(mapId: string, level: AiLevel, limit = 50, fixBugs = false): Promise<LeaderboardEntry[]> {
    const m = this.d.maps[mapId];
    if (!m) return [];
    const best = new Map<string, WonRun>();
    for (const r of Object.values(this.d.runs)) {
      if (r.mapId !== mapId || r.level !== level || r.version !== m.version || !!r.fixBugs !== fixBugs || r.status !== 'verified' || !isWon(r)) continue;
      const cur = best.get(r.user);
      if (!cur || compareRuns(entry(r), entry(cur)) < 0) best.set(r.user, r);
    }
    return [...best.values()]
      .sort((a, b) => compareRuns(entry(a), entry(b)))
      .slice(0, limit)
      .map((r, i) => ({ rank: i + 1, player: { id: r.user, name: this.d.profiles[r.user]?.name ?? '?' }, ...entry(r), at: r.at ?? '' }));
  }

  async startMissionRun(missionId: string, level: AiLevel, fixBugs = false): Promise<MissionRunTicket> {
    const me = this.me();
    const run: StoredMissionRun = { runId: this.id('q'), missionId, seed: this.newSeed(), level, aiRevision: AI_REVISION, ...(fixBugs ? { fixBugs } : {}), user: me.id, status: 'started' };
    (this.d.missionRuns ??= {})[run.runId] = run;
    this.save();
    return ticketOf(run);
  }
  async submitMissionRun(sub: MissionRunSubmission): Promise<MissionRunResult> {
    const me = this.me();
    const run = this.d.missionRuns?.[sub.runId];
    if (!run || run.user !== me.id) throw new OnlineError('notFound');
    if (run.status !== 'started') throw new OnlineError('invalid', 'submitted');
    const mission = checkMissionContent(sub.mission, run.missionId);
    if (!mission.ok) throw new OnlineError('invalid', `mission.${mission.reason}`);
    const r = verifyMissionRun(mission.value, run.seed, run.level, run.aiRevision, sub, { fixBugs: run.fixBugs });
    if (!r.ok) return this.reject(run, r.reason);
    Object.assign(run, { status: 'verified', hash: await missionHash(mission.value), score: r.value, timeMs: playedTime(sub.timeMs), at: this.now() });
    this.save();
    const board = r.value.won ? await this.missionLeaderboard(run.missionId, run.level, { limit: 100, mapHash: run.hash, fixBugs: run.fixBugs }) : [];
    return { ok: true, score: r.value, position: board.find((e) => e.player.id === me.id)?.position ?? null };
  }
  async missionLeaderboard(missionId: string, level: AiLevel, { limit = 20, mapHash, fixBugs = false }: MissionBoardQuery = {}): Promise<MissionLeaderboardEntry[]> {
    const done = Object.values(this.d.missionRuns ?? {}).filter((r) => r.missionId === missionId && r.status === 'verified');
    // The asker's own content, else the mission as most players' ROMs give it (as the server's
    // mission_leaderboard): players per hash; equal counts: the content verified first.
    const contents = new Map<string, { users: Set<string>; first: string }>();
    for (const r of done) {
      if (!r.hash) continue;
      const c = contents.get(r.hash) ?? { users: new Set<string>(), first: r.at ?? '' };
      c.users.add(r.user);
      if ((r.at ?? '') < c.first) c.first = r.at ?? '';
      contents.set(r.hash, c);
    }
    // As the server's: which content is the common one is counted over every variant's games, the board over one variant's.
    const content = mapHash ?? [...contents].sort(([, a], [, b]) => b.users.size - a.users.size || a.first.localeCompare(b.first))[0]?.[0];
    const best = new Map<string, MissionLeaderboardEntry>();
    for (const r of done) {
      if (r.hash !== content || r.level !== level || r.aiRevision !== AI_REVISION || !!r.fixBugs !== fixBugs || !r.score?.won) continue;
      const e = { position: 0, player: { id: r.user, name: this.d.profiles[r.user]?.name ?? '?' }, score: r.score.total, rank: r.score.rank, days: r.score.days, unitsLost: r.score.unitsLost, timeMs: r.timeMs ?? 0, at: r.at ?? '' };
      const cur = best.get(r.user);
      if (!cur || compareMissionResults(e, cur) < 0) best.set(r.user, e);
    }
    const me = this.user()?.id;
    return [...best.values()]
      .sort(compareMissionResults)
      .map((e, i) => ({ ...e, position: i + 1 }))
      .filter((e) => e.position <= limit || e.player.id === me);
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

/** The ticket handed back for a stored run (what the server's start_run answers). */
function ticketOf<T extends { user: string; status: string }>(run: T): Omit<T, 'user' | 'status'> {
  const { user: _u, status: _s, ...ticket } = run;
  return ticket;
}

/** The time the device measured, as stored (a whole number of ms, 0 when missing or negative). */
const playedTime = (ms: number) => Math.max(0, Math.round(ms) || 0);

/** A verified run the player won: the only ones a leaderboard lists. */
type WonRun = StoredRun & { score: RunScore };
const isWon = (r: StoredRun): r is WonRun => !!r.score?.won;

const entry = (r: WonRun) => ({ days: r.score.days, unitsLost: r.score.unitsLost, timeMs: r.timeMs ?? 0 });
