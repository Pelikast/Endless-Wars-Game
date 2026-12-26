import type { Action, GameId, MapDef } from '@awm/engine';
import type { AiLevel } from '@awm/ai';
import type { RunClaim } from './claims.js';

/** Shapes exchanged with the online service (the same on every backend). */

export interface Profile {
  id: string;
  name: string;
}

/** Marks out of 5 a player gives a map (each one optional but at least one). */
export interface Rating {
  fun?: number;
  balance?: number;
  looks?: number;
  /** How hard the map felt (1 easy … 5 very hard): shown, not used to rank. */
  difficulty?: number;
}
export const RATING_KEYS = ['fun', 'balance', 'looks', 'difficulty'] as const;
export type RatingKey = (typeof RATING_KEYS)[number];

/** What a creator writes about a map when publishing it. */
export interface MapMeta {
  description: string;
  tags: string[];
}

/** A published map as listed by a search (without its tiles). */
export interface MapSummary {
  id: string;
  /** null: the author deleted their account (the map stays, shown as by a "deleted player"). */
  owner: Profile | null;
  name: string;
  description: string;
  tags: string[];
  base: GameId;
  custom: boolean;
  width: number;
  height: number;
  players: number;
  version: number;
  createdAt: string;
  updatedAt: string;
  /** Players who finished a ranked game on it. */
  plays: number;
  ratings: number;
  /** Average of each mark (null while nobody gave it). */
  averages: Record<RatingKey, number | null>;
  /** A challenge of the day: the day it opened, 'YYYY-MM-DD' (absent: a shared map). */
  dailyOn?: string;
}

export interface PublishedMap extends MapSummary {
  map: MapDef;
}

/** A challenge of the day as listed: it has no author (`owner` null). */
export interface ChallengeSummary extends MapSummary {
  dailyOn: string;
  /** Levels at which the signed-in player has a verified win, easiest first. */
  wonLevels: AiLevel[];
}

/** A page of the challenges, newest first: `limit` at most 60 (30 when absent). */
export interface ChallengeQuery {
  limit?: number;
  offset?: number;
}

export type MapSort = 'top' | 'new' | 'plays';

export interface MapQuery {
  /** Words looked for in the name, description, tags and author. */
  text?: string;
  base?: GameId;
  players?: number;
  /** true: only custom rules, false: only exact rules. */
  custom?: boolean;
  owner?: string;
  sort?: MapSort;
  limit?: number;
  offset?: number;
}

/** A ranked game handed out by the server: the seed is chosen there so nobody can try seeds until the luck suits them. */
export interface RunTicket {
  runId: string;
  mapId: string;
  version: number;
  seed: number;
  level: AiLevel;
  /** The computer player's revision this game is played and checked with (AI_REVISION of @awm/ai); 0 for runs started before revisions existed. */
  aiRevision: number;
  /** The game's variant: the original game's bugs fixed, with a leaderboard of its own. Absent: the original (tickets of older servers and clients). */
  fixBugs?: boolean;
}

/** A finished ranked game sent for checking. */
export interface RunSubmission {
  runId: string;
  /** CO and tag partner of each player (the computer players keep the map's). */
  cos: (string | null)[];
  tagCos?: (string | null)[];
  actions: Action[];
  /** Time the player spent, as measured on the device (shown, never trusted to rank first). */
  timeMs: number;
  /** `RULES_REVISION` the game was started with (absent: a client older than the revisions). */
  rules?: number;
  /** What the device found at the end, kept if the rules changed since and the replay refuses the game (`refusal`). */
  claim?: RunClaim;
}

/**
 * A game started without the server (signed out or offline): the device drew its seed. `key`, a UUID of
 * the device's, names it: the same key is the same run.
 */
export interface DeviceRun {
  key: string;
  mapId: string;
  version: number;
  level: AiLevel;
  seed: number;
  aiRevision: number;
  fixBugs?: boolean;
  playedAt: string;
}

/** Score of a game once the server replayed it. */
export interface RunScore {
  won: boolean;
  days: number;
  unitsLost: number;
  unitsBuilt: number;
  damageDealt: number;
}

/** `pending`: the replay is not finished yet (`done` of `total` actions checked). */
export type RunResult = { ok: true; score: RunScore; rank: number | null } | { ok: false; reason: string; done?: number; total?: number };

export interface LeaderboardEntry {
  rank: number;
  player: Profile;
  days: number;
  unitsLost: number;
  timeMs: number;
  at: string;
  /** false: the result as the device claimed it, never replayed by the server (shown after every verified one). */
  verified: boolean;
}
