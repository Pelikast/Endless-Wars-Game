import type { BugFixId, GameId, MapDef } from '@awm/engine';
import { AI_LEVELS, type AiLevel } from '@awm/ai';
import { isDay } from './daily.js';
import type { MissionLeaderboardEntry, MissionRunTicket } from './mission-runs.js';
import { checkCloudSave, type CloudSave } from './saves.js';
import type { OnlineErrorCode } from './service.js';
import type { ChallengeSummary, LeaderboardEntry, MapSummary, RatingKey, RunTicket } from './types.js';
import { rowBugFixes } from './validate.js';

/**
 * What the Supabase project answers, as its schema (supabase/migrations) and GoTrue define it, and the
 * mapping to the service's types. These shapes are the server's contract, not checked at run time:
 * what a client must not trust (saves) goes through the shared checks.
 */

/** The `maps` columns `SUMMARY` selects, with the owner's profile embedded (null once the author deleted their account). */
export interface MapRow {
  id: string;
  owner: { id: string; name: string | null } | null;
  name: string;
  description: string | null;
  tags: string[] | null;
  base: GameId;
  custom: boolean | null;
  width: number;
  height: number;
  players: number;
  version: number;
  created_at: string;
  updated_at: string;
  plays: number | null;
  ratings: number | null;
  avg_fun: number | null;
  avg_balance: number | null;
  avg_looks: number | null;
  avg_difficulty: number | null;
  /** A challenge's day; absent before the `daily_challenges` migration and where it is not asked for. */
  daily_on?: string | null;
}

/** A line of `daily_challenges`: a challenge has no owner. */
export type ChallengeRow = Omit<MapRow, 'owner'> & { won_levels: string[] | null };

export type MapWithDataRow = MapRow & { data: MapDef };

export type RatingRow = Record<RatingKey, number | null>;

export interface SaveRow {
  slot: unknown;
  revision: number | string;
  format: unknown;
  data: unknown;
  updated_at: unknown;
}

/** GoTrue's answer to a sign-in or a token refresh. */
export interface TokenAnswer {
  access_token: string;
  refresh_token: string;
  /** Seconds. */
  expires_in: number;
}

/** GoTrue's answer to `verify`: the caller checks the user id and the access token before keeping it. */
export type VerifyAnswer = (TokenAnswer & { user?: { id?: unknown } }) | null;

/** The body of a refusal: the edge functions' codes, or PostgREST's / GoTrue's messages. */
export interface ErrorBody {
  error?: OnlineErrorCode | string;
  reason?: string;
  message?: string;
  msg?: string;
}

export interface RunTicketRow {
  run_id: string;
  map_id: string;
  version: number;
  seed: number;
  level: AiLevel;
  ai_revision: number;
  /** Absent before the `fixed_bugs` migration. */
  fixed_bugs?: boolean;
  /** Null for a run without a list (no fix, or an older client's `fixed_bugs`); absent before the `bug_fixes` migration. */
  bug_fixes?: BugFixId[] | null;
}

export interface MissionRunTicketRow {
  run_id: string;
  mission_id: string;
  seed: number;
  level: AiLevel;
  ai_revision: number;
  fixed_bugs?: boolean;
  bug_fixes?: BugFixId[] | null;
}

/** A leaderboard line: `rank` / `place` come as bigint text from row_number(). */
interface BoardRow {
  user_id: string;
  name: string;
  days: number;
  units_lost: number;
  time_ms: number | null;
  at: string;
  /** Absent before the `kept_scores` migration: every line was verified then. */
  verified?: boolean;
}

export type LeaderboardRow = BoardRow & { rank: number | string };
export type MissionLeaderboardRow = BoardRow & { place: number | string; score: number | null; grade: MissionLeaderboardEntry['rank'] };

export function mapSummary(r: MapRow): MapSummary {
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
    ...(isDay(r.daily_on) ? { dailyOn: r.daily_on } : {}),
  };
}

/** A listed challenge; null for a row without its day (left out of the list). */
export function challengeSummary(r: ChallengeRow): ChallengeSummary | null {
  if (!isDay(r.daily_on)) return null;
  return { ...mapSummary({ ...r, owner: null }), dailyOn: r.daily_on, wonLevels: AI_LEVELS.filter((l) => r.won_levels?.includes(l)) };
}

export function runTicket(r: RunTicketRow): RunTicket {
  const fixBugs = rowBugFixes(r);
  return { runId: r.run_id, mapId: r.map_id, version: r.version, seed: r.seed, level: r.level, aiRevision: r.ai_revision, ...(fixBugs ? { fixBugs } : {}) };
}

export function missionRunTicket(r: MissionRunTicketRow): MissionRunTicket {
  const fixBugs = rowBugFixes(r);
  return { runId: r.run_id, missionId: r.mission_id, seed: r.seed, level: r.level, aiRevision: r.ai_revision, ...(fixBugs ? { fixBugs } : {}) };
}

export function leaderboardEntry(r: LeaderboardRow): LeaderboardEntry {
  return { rank: Number(r.rank), player: { id: r.user_id, name: r.name }, days: r.days, unitsLost: r.units_lost, timeMs: r.time_ms ?? 0, at: r.at, verified: r.verified ?? true };
}

export function missionLeaderboardEntry(r: MissionLeaderboardRow): MissionLeaderboardEntry {
  return {
    position: Number(r.place),
    player: { id: r.user_id, name: r.name },
    score: r.score,
    rank: r.grade,
    days: r.days,
    unitsLost: r.units_lost,
    timeMs: r.time_ms ?? 0,
    at: r.at,
    verified: r.verified ?? true,
  };
}

/** A `saves` row read back: kept only when every field checks (a damaged row is left out). */
export function cloudSave(r: SaveRow): CloudSave | null {
  const checked = checkCloudSave({ slot: r.slot, revision: Number(r.revision), format: r.format, data: r.data, updatedAt: r.updated_at });
  return checked.ok ? checked.value : null;
}
