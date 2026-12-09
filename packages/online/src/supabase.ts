import type { MapDef } from '@awm/engine';
import { AI_REVISION, type AiLevel } from '@awm/ai';
import { cleanName, isEmail, MAX_REPORT, OnlineError, type OnlineErrorCode, type OnlineService } from './service.js';
import type { MissionBoardQuery, MissionLeaderboardEntry, MissionRunResult, MissionRunSubmission, MissionRunTicket } from './mission-runs.js';
import { checkCloudSave, type CloudSave } from './saves.js';
import { checkProblemReport } from './problems.js';
import { checkPublish, cleanMeta } from './validate.js';
import { RATING_KEYS, type LeaderboardEntry, type MapMeta, type MapQuery, type MapSummary, type Profile, type PublishedMap, type Rating, type RunResult, type RunSubmission, type RunTicket } from './types.js';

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

type Row = Record<string, any>;

/** What an edge function that replays a game answers; "pending": call again (`resume`) to carry on. */
type ReplayAnswer = { ok: boolean; reason?: string; done?: number; total?: number };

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
    return null;
  }
}

function summary(r: Row): MapSummary {
  return {
    id: r.id,
    // The author deleted their account: `maps.owner` is null, and so is its embedded profile.
    owner: typeof r.owner?.id === 'string' ? { id: r.owner.id, name: r.owner.name ?? '?' } : null,
    name: r.name,
    description: r.description ?? '',
    tags: r.tags ?? [],
    base: r.base,
    custom: !!r.custom,
    width: r.width,
    height: r.height,
    players: r.players,
    version: r.version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    plays: r.plays ?? 0,
    ratings: r.ratings ?? 0,
    averages: { fun: r.avg_fun ?? null, balance: r.avg_balance ?? null, looks: r.avg_looks ?? null, difficulty: r.avg_difficulty ?? null },
  };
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
      const r = await this.call('POST', '/auth/v1/token?grant_type=refresh_token', { refresh_token: s.refresh }, false);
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

  private async call(method: string, path: string, body?: unknown, auth: boolean | 'required' = true, headers: Record<string, string> = {}): Promise<any> {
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
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!res.ok) {
      const known: OnlineErrorCode[] = ['signedOut', 'notFound', 'notOwner', 'invalid', 'badCode'];
      if (data && known.includes(data.error)) throw new OnlineError(data.error, data.reason);
      if (path.startsWith('/auth/v1/verify')) throw new OnlineError('badCode');
      if (res.status === 401) throw new OnlineError('signedOut');
      if (res.status === 404) throw new OnlineError('notFound');
      if (res.status === 403) throw new OnlineError('notOwner');
      if (res.status === 429) throw new OnlineError('invalid', 'tooMany');
      // 409: PostgREST's answer to a unique or foreign key violation.
      if (res.status === 409) throw new OnlineError('invalid', 'duplicate');
      if (res.status === 400 || res.status === 422) throw new OnlineError('invalid', data?.message ?? data?.msg);
      throw new OnlineError('server', String(res.status));
    }
    return data;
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
    const r = await this.call('POST', '/auth/v1/verify', { type: 'email', email: email.trim(), token: code.trim() }, false);
    const id = r?.user?.id;
    if (typeof id !== 'string' || typeof r.access_token !== 'string') throw new OnlineError('server', 'verify');
    const fallback = email.trim().split('@')[0]!;
    let name = fallback;
    try {
      // Read with the new token directly: the session is kept only once complete.
      const rows: Row[] = await this.call('GET', `/rest/v1/profiles?id=eq.${encodeURIComponent(id)}&select=id,name`, undefined, false, { Authorization: `Bearer ${r.access_token}` });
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
    const me = this.user();
    if (!me) throw new OnlineError('signedOut');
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
    const checked = checkPublish(map);
    if (!checked.ok) throw new OnlineError('invalid', checked.reason);
    const r = await this.call('POST', '/functions/v1/publish-map', { map: checked.value, meta: cleanMeta(meta), ...(id ? { id } : {}) }, 'required');
    const got = await this.get(r.id);
    if (!got) throw new OnlineError('notFound');
    const { map: _m, ...s } = got;
    return s;
  }
  async unpublish(id: string): Promise<void> {
    const rows: Row[] = await this.call('DELETE', `/rest/v1/maps?id=eq.${encodeURIComponent(id)}`, undefined, 'required', { Prefer: 'return=representation' });
    if (!rows.length) throw new OnlineError('notFound');
  }
  async search(q: MapQuery): Promise<MapSummary[]> {
    const rows: Row[] = await this.call('POST', `/rest/v1/rpc/search_maps?select=${SUMMARY}`, {
      p_text: q.text ?? null,
      p_base: q.base ?? null,
      p_players: q.players ?? null,
      p_custom: q.custom ?? null,
      p_owner: q.owner ?? null,
      p_sort: q.sort ?? 'top',
      p_limit: q.limit ?? 20,
      p_offset: q.offset ?? 0,
    });
    return rows.map(summary);
  }
  async get(id: string): Promise<PublishedMap | null> {
    const rows: Row[] = await this.call('GET', `/rest/v1/maps?id=eq.${encodeURIComponent(id)}&select=${SUMMARY},data`);
    return rows[0] ? { ...summary(rows[0]), map: rows[0].data as MapDef } : null;
  }
  async rate(id: string, rating: Rating): Promise<void> {
    const me = this.user();
    if (!me) throw new OnlineError('signedOut');
    const row = { map_id: id, user_id: me.id, fun: rating.fun ?? null, balance: rating.balance ?? null, looks: rating.looks ?? null, difficulty: rating.difficulty ?? null };
    await this.call('POST', '/rest/v1/ratings?on_conflict=map_id,user_id', row, 'required', { Prefer: 'resolution=merge-duplicates,return=minimal' });
  }
  async myRating(id: string): Promise<Rating | null> {
    const me = this.user();
    if (!me) return null;
    const rows: Row[] = await this.call('GET', `/rest/v1/ratings?map_id=eq.${encodeURIComponent(id)}&user_id=eq.${encodeURIComponent(me.id)}&select=fun,balance,looks,difficulty`);
    if (!rows[0]) return null;
    const r: Rating = {};
    for (const k of RATING_KEYS) if (rows[0][k] !== null) r[k] = rows[0][k];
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

  async startRun(mapId: string, level: AiLevel): Promise<RunTicket> {
    const rows: Row[] = await this.call('POST', '/rest/v1/rpc/start_run', { p_map: mapId, p_level: level, p_ai_revision: AI_REVISION }, 'required');
    const r = rows[0];
    if (!r) throw new OnlineError('notFound');
    return { runId: r.run_id, mapId: r.map_id, version: r.version, seed: r.seed, level: r.level, aiRevision: r.ai_revision };
  }
  /** Calls an edge function that replays a game, again while it answers "pending" (each call gets a short CPU budget on the server). */
  private async untilReplayed<R extends ReplayAnswer>(fn: string, body: unknown, resume: (r: R) => unknown, onProgress?: (done: number, total: number) => void): Promise<R> {
    let r: R = await this.call('POST', `/functions/v1/${fn}`, body, 'required');
    for (let i = 0; i < MAX_RESUMES && !r.ok && r.reason === 'pending'; i++) {
      if (r.total) onProgress?.(r.done ?? 0, r.total);
      r = await this.call('POST', `/functions/v1/${fn}`, resume(r), 'required');
    }
    return r;
  }
  submitRun(sub: RunSubmission, onProgress?: (done: number, total: number) => void): Promise<RunResult> {
    return this.untilReplayed<RunResult>('submit-run', sub, () => ({ runId: sub.runId, resume: true }), onProgress);
  }
  async leaderboard(mapId: string, level: AiLevel, limit = 50): Promise<LeaderboardEntry[]> {
    const rows: Row[] = await this.call('POST', '/rest/v1/rpc/leaderboard', { p_map: mapId, p_level: level, p_limit: limit });
    return rows.map((r) => ({ rank: Number(r.rank), player: { id: r.user_id, name: r.name }, days: r.days, unitsLost: r.units_lost, timeMs: r.time_ms ?? 0, at: r.at }));
  }

  async startMissionRun(missionId: string, level: AiLevel): Promise<MissionRunTicket> {
    const rows: Row[] = await this.call('POST', '/rest/v1/rpc/start_mission_run', { p_mission: missionId, p_level: level, p_ai_revision: AI_REVISION }, 'required');
    const r = rows[0];
    if (!r) throw new OnlineError('notFound');
    return { runId: r.run_id, missionId: r.mission_id, seed: r.seed, level: r.level, aiRevision: r.ai_revision };
  }
  async submitMissionRun(sub: MissionRunSubmission, onProgress?: (done: number, total: number) => void): Promise<MissionRunResult> {
    // The server keeps only the hash of where a long replay stopped: the device carries the checkpoint back, with the mission.
    type Answer = MissionRunResult & { checkpoint?: string };
    const resume = (r: Answer) => ({ runId: sub.runId, resume: true, mission: sub.mission, ...(typeof r.checkpoint === 'string' ? { checkpoint: r.checkpoint } : {}) });
    const { checkpoint: _checkpoint, ...r } = await this.untilReplayed<Answer>('submit-mission-run', sub, resume, onProgress);
    return r;
  }
  async missionLeaderboard(missionId: string, level: AiLevel, { limit = 20, mapHash }: MissionBoardQuery = {}): Promise<MissionLeaderboardEntry[]> {
    const args = { p_mission: missionId, p_level: level, p_ai_revision: AI_REVISION, p_limit: limit, ...(mapHash ? { p_map_hash: mapHash } : {}) };
    const rows: Row[] = await this.call('POST', '/rest/v1/rpc/mission_leaderboard', args);
    return rows.map((r) => ({
      position: Number(r.place),
      player: { id: r.user_id, name: r.name },
      score: r.score,
      rank: r.grade,
      days: r.days,
      unitsLost: r.units_lost,
      timeMs: r.time_ms ?? 0,
      at: r.at,
    }));
  }

  async listSaves(): Promise<CloudSave[]> {
    const me = this.user();
    if (!me) throw new OnlineError('signedOut');
    const rows: Row[] = await this.call('GET', `/rest/v1/saves?user_id=eq.${encodeURIComponent(me.id)}&select=${SAVE_COLUMNS}`, undefined, 'required');
    return rows.map(cloudSave).filter((s): s is CloudSave => s !== null);
  }
  async putSave(save: CloudSave): Promise<CloudSave | null> {
    const me = this.user();
    if (!me) throw new OnlineError('signedOut');
    const checked = checkCloudSave(save);
    if (!checked.ok) throw new OnlineError('invalid', checked.reason);
    const { slot, revision, format, data } = checked.value;
    // The table's trigger skips a stale revision: the upsert then returns no row.
    const rows: Row[] = await this.call('POST', `/rest/v1/saves?on_conflict=user_id,slot&select=${SAVE_COLUMNS}`, { user_id: me.id, slot, revision, format, data }, 'required', {
      Prefer: 'resolution=merge-duplicates,return=representation',
    });
    return rows[0] ? cloudSave(rows[0]) : null;
  }

  async sendProblemReport(text: string, document: object): Promise<string> {
    // Same checks as the server, to explain a refusal without a round trip.
    const checked = checkProblemReport({ message: text, document });
    if (!checked.ok) throw new OnlineError('invalid', checked.reason);
    // The token goes along when the player is signed in, so the report is erased with their account.
    const r = await this.call('POST', '/functions/v1/report-problem', { message: checked.value.message, document: checked.value.document });
    if (typeof r?.id !== 'string') throw new OnlineError('server', 'report');
    return r.id;
  }
}

/** A `saves` row read back: kept only when every field checks (a damaged row is left out). */
function cloudSave(r: Row): CloudSave | null {
  const checked = checkCloudSave({ slot: r.slot, revision: Number(r.revision), format: r.format, data: r.data, updatedAt: r.updated_at });
  return checked.ok ? checked.value : null;
}

/** The real service when a project is configured, otherwise `fallback` (the on-device one). */
export function createOnlineService(cfg: Partial<SupabaseConfig> | undefined, fallback: () => OnlineService, store?: SessionStore): OnlineService {
  return cfg?.url && cfg.anonKey ? new SupabaseService({ url: cfg.url, anonKey: cfg.anonKey }, store) : fallback();
}
