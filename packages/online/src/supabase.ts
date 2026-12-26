import { normaliseBugFixes, type BugFixes, type MapDef } from '@awm/engine';
import { AI_REVISION, type AiLevel } from '@awm/ai';
import { cleanName, isEmail, MAX_REPORT, OnlineError, signedIn, validOrThrow, type OnlineErrorCode, type OnlineService } from './service.js';
import type { DeviceMissionRun, MissionBoardQuery, MissionLeaderboardEntry, MissionRunResult, MissionRunSubmission, MissionRunTicket, OldRecord } from './mission-runs.js';
import { checkCloudSave, type CloudSave } from './saves.js';
import {
  challengeSummary,
  cloudSave,
  leaderboardEntry,
  mapSummary,
  missionLeaderboardEntry,
  missionRunTicket,
  runTicket,
  type ChallengeRow,
  type ErrorBody,
  type LeaderboardRow,
  type MapRow,
  type MapWithDataRow,
  type MissionLeaderboardRow,
  type MissionRunTicketRow,
  type RatingRow,
  type RunTicketRow,
  type SaveRow,
  type TokenAnswer,
  type VerifyAnswer,
} from './supabase-rows.js';
import { checkProblemReport } from './problems.js';
import { checkPublish, cleanMeta } from './validate.js';
import { RATING_KEYS, type ChallengeQuery, type ChallengeSummary, type DeviceRun, type LeaderboardEntry, type MapMeta, type MapQuery, type MapSummary, type Profile, type PublishedMap, type Rating, type RunResult, type RunSubmission, type RunTicket } from './types.js';

/** Project settings: the public URL and the anonymous key (public by design; never the service role key). */
export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

interface AuthSession {
  access: string;
  refresh: string;
  /** Expiry, in ms since 1970. */
  expires: number;
  profile: Profile;
}

/** Where the sign-in is kept between visits (localStorage in the app). */
export interface SessionStore {
  get(): string | null;
  set(v: string | null): void;
}

/** Calls that carry on a long replay (each about 1.5 s on the server) before leaving it pending. */
const MAX_RESUMES = 80;

const SUMMARY =
  'id,name,description,tags,base,custom,width,height,players,version,created_at,updated_at,plays,ratings,avg_fun,avg_balance,avg_looks,avg_difficulty,owner:profiles!maps_owner_fkey(id,name)';

const SAVE_COLUMNS = 'slot,revision,format,data,updated_at';

/** Most old records one call of `submit_old_records` takes. */
const OLD_RECORDS_PER_CALL = 1000;

/** What an edge function that replays a game answers; "pending": call again (`resume`) to carry on. */
type ReplayAnswer = { ok: boolean; reason?: string; done?: number; total?: number };

/**
 * What a start function is sent of the fixes, nothing when there is none: `p_fixed_bugs` (the board; alone,
 * `true`, the fixes of an older game) and the list beside it when there is one.
 */
function variantArgs(wanted: BugFixes | undefined) {
  const fixBugs = normaliseBugFixes(wanted);
  if (!fixBugs) return {};
  return { p_fixed_bugs: true, ...(fixBugs === true ? {} : { p_bug_fixes: fixBugs }) };
}

/** A session read back from the store, or null when it is missing or not in the expected shape. */
function readSession(saved: string | null | undefined): AuthSession | null {
  if (!saved) return null;
  try {
    const s = JSON.parse(saved) as Partial<AuthSession> | null;
    const ok =
      typeof s?.access === 'string' &&
      typeof s.refresh === 'string' &&
      typeof s.expires === 'number' &&
      typeof s.profile?.id === 'string' &&
      typeof s.profile.name === 'string';
    return ok ? (s as AuthSession) : null;
  } catch {
    // A damaged saved session: signed out, the player asks for a new code.
    return null;
  }
}

/**
 * The online service on a Supabase project, with plain `fetch` (no SDK in
 * the bundle): GoTrue for e-mail codes, PostgREST for reads and marks, and
 * the `publish-map` / `submit-run` edge functions for checked writes.
 */
export class SupabaseService implements OnlineService {
  readonly remote = true;
  private session: AuthSession | null = null;
  private listeners = new Set<(p: Profile | null) => void>();
  /** The token refresh under way: concurrent calls share it (a refresh token is spent once). */
  private refreshing: Promise<string> | null = null;

  constructor(
    private cfg: SupabaseConfig,
    private store?: SessionStore,
    private http: typeof fetch = (...a) => fetch(...a),
    private clock: () => number = Date.now,
  ) {
    let saved: string | null | undefined;
    try {
      saved = store?.get();
    } catch {
      // Storage refused (private browsing, blocked cookies): start signed out.
      saved = null;
    }
    this.session = readSession(saved);
  }

  private keep(s: AuthSession | null) {
    this.session = s;
    this.store?.set(s ? JSON.stringify(s) : null);
    for (const cb of this.listeners) cb(s?.profile ?? null);
  }

  /** A valid access token (refreshed when close to expiry), or null when signed out. */
  private async token(): Promise<string | null> {
    const s = this.session;
    if (!s) return null;
    if (this.clock() < s.expires - 60_000) return s.access;
    this.refreshing ??= this.refresh(s).finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  private async refresh(s: AuthSession): Promise<string> {
    try {
      const r = await this.call<TokenAnswer>('POST', '/auth/v1/token?grant_type=refresh_token', { refresh_token: s.refresh }, false);
      // Signed out (or in again) while the refresh was under way: that choice stands.
      if (this.session !== s) {
        if (!this.session) throw new OnlineError('signedOut');
        return this.session.access;
      }
      this.keep({ ...s, access: r.access_token, refresh: r.refresh_token, expires: this.clock() + r.expires_in * 1000 });
      return r.access_token;
    } catch (e) {
      // The auth server refused the refresh token: signed out. A network or server failure keeps the session for a later try.
      if (e instanceof OnlineError && e.code !== 'network' && e.code !== 'server' && this.session === s) this.keep(null);
      throw e;
    }
  }

  /** One request; the answer is typed by the caller after the shape the server's schema gives it (supabase-rows.ts). */
  private async call<T = unknown>(method: string, path: string, body?: unknown, auth: boolean | 'required' = true, headers: Record<string, string> = {}): Promise<T> {
    const token = auth ? await this.token() : null;
    if (auth === 'required' && !token) throw new OnlineError('signedOut');
    let res: Response;
    try {
      res = await this.http(this.cfg.url.replace(/\/$/, '') + path, {
        method,
        headers: {
          apikey: this.cfg.anonKey,
          Authorization: `Bearer ${token ?? this.cfg.anonKey}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new OnlineError('network');
    }
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // Not JSON (plain text, a proxy's error page): kept as is; a failure is told by its status below.
      data = text;
    }
    if (!res.ok) {
      const body = typeof data === 'object' ? (data as ErrorBody | null) : null;
      const known: OnlineErrorCode[] = ['signedOut', 'notFound', 'notOwner', 'invalid', 'badCode'];
      const code = known.find((k) => k === body?.error);
      if (code) throw new OnlineError(code, body?.reason);
      if (path.startsWith('/auth/v1/verify')) throw new OnlineError('badCode');
      if (res.status === 401) throw new OnlineError('signedOut');
      if (res.status === 404) throw new OnlineError('notFound');
      if (res.status === 403) throw new OnlineError('notOwner');
      if (res.status === 429) throw new OnlineError('invalid', 'tooMany');
      // 409: PostgREST's answer to a unique or foreign key violation.
      if (res.status === 409) throw new OnlineError('invalid', 'duplicate');
      if (res.status === 400 || res.status === 422) throw new OnlineError('invalid', body?.message ?? body?.msg);
      throw new OnlineError('server', String(res.status));
    }
    return data as T;
  }

  /** A signed-in request on this session, for the services that share its token (`SupabaseMatches`). */
  request<T>(method: string, path: string, body?: unknown): Promise<T> {
    return this.call<T>(method, path, body, 'required');
  }

  user(): Profile | null {
    return this.session?.profile ?? null;
  }
  onUserChange(cb: (p: Profile | null) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  async requestCode(email: string): Promise<void> {
    if (!isEmail(email)) throw new OnlineError('invalid', 'email');
    await this.call('POST', '/auth/v1/otp', { email: email.trim(), create_user: true }, false);
  }
  async verifyCode(email: string, code: string): Promise<Profile> {
    const r = await this.call<VerifyAnswer>('POST', '/auth/v1/verify', { type: 'email', email: email.trim(), token: code.trim() }, false);
    const id = r?.user?.id;
    if (!r || typeof id !== 'string' || typeof r.access_token !== 'string') throw new OnlineError('server', 'verify');
    const fallback = email.trim().split('@')[0]!;
    let name = fallback;
    try {
      // Read with the new token directly: the session is kept only once complete.
      const rows = await this.call<{ name: string | null }[]>('GET', `/rest/v1/profiles?id=eq.${encodeURIComponent(id)}&select=id,name`, undefined, false, { Authorization: `Bearer ${r.access_token}` });
      name = rows[0]?.name ?? fallback;
    } catch {
      // The code is spent: stay signed in; the e-mail name stands in for the profile's until the next sign-in.
    }
    const profile = { id, name };
    this.keep({ access: r.access_token, refresh: r.refresh_token, expires: this.clock() + r.expires_in * 1000, profile });
    return profile;
  }
  async signOut(): Promise<void> {
    try {
      if (this.session) await this.call('POST', '/auth/v1/logout', {});
    } catch {
      // Signed out on this device whatever the server says.
    }
    this.keep(null);
  }
  async rename(name: string): Promise<Profile> {
    const me = signedIn(this);
    const n = cleanName(name);
    if (!n) throw new OnlineError('invalid', 'name');
    await this.call('PATCH', `/rest/v1/profiles?id=eq.${encodeURIComponent(me.id)}`, { name: n }, 'required', { Prefer: 'return=minimal' });
    const profile = { id: me.id, name: n };
    this.keep({ ...this.session!, profile });
    return profile;
  }
  async deleteAccount(): Promise<void> {
    await this.call('POST', '/functions/v1/delete-account', { confirm: true }, 'required');
    // The sign-in went with the account: nothing to tell the auth server.
    this.keep(null);
  }

  async publish(map: MapDef, meta: MapMeta, id?: string): Promise<MapSummary> {
    // Same checks as the server, to explain a refusal without a round trip.
    const checked = validOrThrow(checkPublish(map));
    const r = await this.call<{ id: string }>('POST', '/functions/v1/publish-map', { map: checked, meta: cleanMeta(meta), ...(id ? { id } : {}) }, 'required');
    const got = await this.get(r.id);
    if (!got) throw new OnlineError('notFound');
    const { map: _m, ...s } = got;
    return s;
  }
  async unpublish(id: string): Promise<void> {
    const rows = await this.call<unknown[]>('DELETE', `/rest/v1/maps?id=eq.${encodeURIComponent(id)}`, undefined, 'required', { Prefer: 'return=representation' });
    if (!rows.length) throw new OnlineError('notFound');
  }
  async search(q: MapQuery): Promise<MapSummary[]> {
    const rows = await this.call<MapRow[]>('POST', `/rest/v1/rpc/search_maps?select=${SUMMARY}`, {
      p_text: q.text ?? null,
      p_base: q.base ?? null,
      p_players: q.players ?? null,
      p_custom: q.custom ?? null,
      p_owner: q.owner ?? null,
      p_sort: q.sort ?? 'top',
      p_limit: q.limit ?? 20,
      p_offset: q.offset ?? 0,
    });
    return rows.map(mapSummary);
  }
  /** The row of one map with its tiles; `daily_on` is left out on a server that predates the challenges. */
  private async mapRows(id: string): Promise<MapWithDataRow[]> {
    const read = (columns: string) => this.call<MapWithDataRow[]>('GET', `/rest/v1/maps?id=eq.${encodeURIComponent(id)}&select=${columns}`);
    try {
      return await read(`${SUMMARY},daily_on,data`);
    } catch (e) {
      if (e instanceof OnlineError && e.code === 'invalid' && e.reason?.includes('daily_on')) return read(`${SUMMARY},data`);
      throw e;
    }
  }
  async get(id: string): Promise<PublishedMap | null> {
    const row = (await this.mapRows(id))[0];
    return row ? { ...mapSummary(row), map: row.data } : null;
  }
  async challenges({ limit = 30, offset = 0 }: ChallengeQuery = {}): Promise<ChallengeSummary[]> {
    const rows = await this.call<ChallengeRow[]>('POST', '/rest/v1/rpc/daily_challenges', { p_limit: limit, p_offset: offset });
    return rows.map(challengeSummary).filter((c) => c !== null);
  }
  async rate(id: string, rating: Rating): Promise<void> {
    const me = signedIn(this);
    const row = { map_id: id, user_id: me.id, fun: rating.fun ?? null, balance: rating.balance ?? null, looks: rating.looks ?? null, difficulty: rating.difficulty ?? null };
    await this.call('POST', '/rest/v1/ratings?on_conflict=map_id,user_id', row, 'required', { Prefer: 'resolution=merge-duplicates,return=minimal' });
  }
  async myRating(id: string): Promise<Rating | null> {
    const me = this.user();
    if (!me) return null;
    const rows = await this.call<RatingRow[]>('GET', `/rest/v1/ratings?map_id=eq.${encodeURIComponent(id)}&user_id=eq.${encodeURIComponent(me.id)}&select=fun,balance,looks,difficulty`);
    const row = rows[0];
    if (!row) return null;
    const r: Rating = {};
    for (const k of RATING_KEYS) {
      const v = row[k];
      if (v !== null) r[k] = v;
    }
    return r;
  }
  async report(id: string, reason: string): Promise<void> {
    // Reporting a map again is a no-op, as on the device (one report per person and map: the table refuses a second one).
    try {
      await this.call('POST', '/rest/v1/reports', { map_id: id, reason: reason.slice(0, MAX_REPORT) }, 'required', { Prefer: 'return=minimal' });
    } catch (e) {
      if (!(e instanceof OnlineError && e.code === 'invalid' && e.reason === 'duplicate')) throw e;
    }
  }

  /** The one row a run-starting function answers. */
  private async startedRow<R>(fn: string, args: object): Promise<R> {
    const rows = await this.call<R[]>('POST', `/rest/v1/rpc/${fn}`, args, 'required');
    const r = rows[0];
    if (!r) throw new OnlineError('notFound');
    return r;
  }

  async startRun(mapId: string, level: AiLevel, fixBugs?: BugFixes): Promise<RunTicket> {
    const args = { p_map: mapId, p_level: level, p_ai_revision: AI_REVISION, ...variantArgs(fixBugs) };
    return runTicket(await this.startedRow<RunTicketRow>('start_run', args));
  }
  async startDeviceRun(g: DeviceRun): Promise<RunTicket> {
    const args = { p_key: g.key, p_map: g.mapId, p_version: g.version, p_level: g.level, p_ai_revision: g.aiRevision, p_seed: g.seed, p_fixed_bugs: false, ...variantArgs(g.fixBugs), p_played_at: g.playedAt };
    return runTicket(await this.startedRow<RunTicketRow>('start_device_run', args));
  }
  /** Calls an edge function that replays a game, again while it answers "pending" (each call gets a short CPU budget on the server). */
  private async untilReplayed<R extends ReplayAnswer>(fn: string, body: unknown, resume: (r: R) => unknown, onProgress?: (done: number, total: number) => void): Promise<R> {
    let r = await this.call<R>('POST', `/functions/v1/${fn}`, body, 'required');
    for (let i = 0; i < MAX_RESUMES && !r.ok && r.reason === 'pending'; i++) {
      if (r.total) onProgress?.(r.done ?? 0, r.total);
      r = await this.call<R>('POST', `/functions/v1/${fn}`, resume(r), 'required');
    }
    return r;
  }
  submitRun(sub: RunSubmission, onProgress?: (done: number, total: number) => void): Promise<RunResult> {
    return this.untilReplayed<RunResult>('submit-run', sub, () => ({ runId: sub.runId, resume: true }), onProgress);
  }
  async leaderboard(mapId: string, level: AiLevel, limit = 50, fixBugs = false): Promise<LeaderboardEntry[]> {
    // `p_unverified`: this client says of a line that it was not verified; older ones never ask for those.
    const args = { p_map: mapId, p_level: level, p_limit: limit, p_unverified: true, ...(fixBugs ? { p_fixed_bugs: true } : {}) };
    const rows = await this.call<LeaderboardRow[]>('POST', '/rest/v1/rpc/leaderboard', args);
    return rows.map(leaderboardEntry);
  }

  async startMissionRun(missionId: string, level: AiLevel, fixBugs?: BugFixes): Promise<MissionRunTicket> {
    const args = { p_mission: missionId, p_level: level, p_ai_revision: AI_REVISION, ...variantArgs(fixBugs) };
    return missionRunTicket(await this.startedRow<MissionRunTicketRow>('start_mission_run', args));
  }
  async startDeviceMissionRun(g: DeviceMissionRun): Promise<MissionRunTicket> {
    const args = { p_key: g.key, p_mission: g.missionId, p_level: g.level, p_ai_revision: g.aiRevision, p_seed: g.seed, p_fixed_bugs: false, ...variantArgs(g.fixBugs), p_played_at: g.playedAt };
    return missionRunTicket(await this.startedRow<MissionRunTicketRow>('start_device_mission_run', args));
  }
  async submitMissionRun(sub: MissionRunSubmission, onProgress?: (done: number, total: number) => void): Promise<MissionRunResult> {
    // The server keeps only the hash of where a long replay stopped: the device carries the checkpoint back, with the mission.
    type Answer = MissionRunResult & { checkpoint?: string };
    const resume = (r: Answer) => ({ runId: sub.runId, resume: true, mission: sub.mission, ...(typeof r.checkpoint === 'string' ? { checkpoint: r.checkpoint } : {}) });
    const { checkpoint: _checkpoint, ...r } = await this.untilReplayed<Answer>('submit-mission-run', sub, resume, onProgress);
    return r;
  }
  async missionLeaderboard(missionId: string, level: AiLevel, { limit = 20, mapHash, fixBugs }: MissionBoardQuery = {}): Promise<MissionLeaderboardEntry[]> {
    const args = { p_mission: missionId, p_level: level, p_ai_revision: AI_REVISION, p_limit: limit, p_unverified: true, ...(mapHash ? { p_map_hash: mapHash } : {}), ...(fixBugs ? { p_fixed_bugs: true } : {}) };
    const rows = await this.call<MissionLeaderboardRow[]>('POST', '/rest/v1/rpc/mission_leaderboard', args);
    return rows.map(missionLeaderboardEntry);
  }
  async sendOldRecords(records: OldRecord[]): Promise<void> {
    const rows = records.map((r) => ({ mission_id: r.missionId, score: r.score, grade: r.rank, days: r.days, units_lost: r.unitsLost, time_ms: r.timeMs, at: r.at }));
    for (let i = 0; i < rows.length; i += OLD_RECORDS_PER_CALL) await this.call('POST', '/rest/v1/rpc/submit_old_records', { p_records: rows.slice(i, i + OLD_RECORDS_PER_CALL) }, 'required');
  }

  async listSaves(): Promise<CloudSave[]> {
    const me = signedIn(this);
    const rows = await this.call<SaveRow[]>('GET', `/rest/v1/saves?user_id=eq.${encodeURIComponent(me.id)}&select=${SAVE_COLUMNS}`, undefined, 'required');
    return rows.map(cloudSave).filter((s): s is CloudSave => s !== null);
  }
  async putSave(save: CloudSave): Promise<CloudSave | null> {
    const me = signedIn(this);
    const { slot, revision, format, data } = validOrThrow(checkCloudSave(save));
    // The table's trigger skips a stale revision: the upsert then returns no row.
    const rows = await this.call<SaveRow[]>('POST', `/rest/v1/saves?on_conflict=user_id,slot&select=${SAVE_COLUMNS}`, { user_id: me.id, slot, revision, format, data }, 'required', {
      Prefer: 'resolution=merge-duplicates,return=representation',
    });
    return rows[0] ? cloudSave(rows[0]) : null;
  }

  async sendProblemReport(text: string, document: object): Promise<string> {
    // Same checks as the server, to explain a refusal without a round trip.
    const checked = validOrThrow(checkProblemReport({ message: text, document }));
    // The token goes along when the player is signed in, so the report is erased with their account.
    const r = await this.call<{ id?: unknown } | null>('POST', '/functions/v1/report-problem', { message: checked.message, document: checked.document });
    if (typeof r?.id !== 'string') throw new OnlineError('server', 'report');
    return r.id;
  }
}

/** The real service when a project is configured, otherwise `fallback` (the on-device one). */
export function createOnlineService(cfg: Partial<SupabaseConfig> | undefined, fallback: () => OnlineService, store?: SessionStore): OnlineService {
  return cfg?.url && cfg.anonKey ? new SupabaseService({ url: cfg.url, anonKey: cfg.anonKey }, store) : fallback();
}
