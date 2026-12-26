import type { BugFixes, MapDef } from '@awm/engine';
import type { AiLevel } from '@awm/ai';
import type { DeviceMissionRun, MissionBoardQuery, MissionLeaderboardEntry, MissionRunResult, MissionRunSubmission, MissionRunTicket, OldRecord } from './mission-runs.js';
import type { CloudSave } from './saves.js';
import type { ChallengeQuery, ChallengeSummary, DeviceRun, LeaderboardEntry, MapMeta, MapQuery, MapSummary, Profile, PublishedMap, Rating, RunResult, RunSubmission, RunTicket } from './types.js';
import type { Checked } from './validate.js';

/**
 * Everything the client does online, whatever the backend: `SupabaseService`
 * talks to the real server, `LocalService` keeps everything on the device
 * (tests, and the app while no server is configured). Both run the same
 * checks (`validate.ts`) and rank the same way.
 */
export interface OnlineService {
  /** true when maps really reach other players. */
  readonly remote: boolean;
  user(): Profile | null;
  /** Called after sign-in, sign-out or rename; returns the unsubscribe function. */
  onUserChange(cb: (p: Profile | null) => void): () => void;
  /** Sends a sign-in code (and link) by e-mail; accounts are created on first sign-in. */
  requestCode(email: string): Promise<void>;
  verifyCode(email: string, code: string): Promise<Profile>;
  signOut(): Promise<void>;
  rename(name: string): Promise<Profile>;
  /**
   * Erases the signed-in player's account at their own request, then signs out: profile, e-mail,
   * cloud saves, ranked and mission games, marks, reports and problem reports. Their published maps stay, with no
   * author (`MapSummary.owner` null), so other players' leaderboards on them survive. Nothing kept
   * only on this device (maps, ROMs, saved games, settings) is touched.
   */
  deleteAccount(): Promise<void>;

  /** Publishes a map, or a new version of one of the player's maps (`id`): leaderboards restart with each version. */
  publish(map: MapDef, meta: MapMeta, id?: string): Promise<MapSummary>;
  unpublish(id: string): Promise<void>;
  search(q: MapQuery): Promise<MapSummary[]>;
  get(id: string): Promise<PublishedMap | null>;
  /**
   * The challenges of the day open now, newest first (the first is today's, `challengeDay`, when the server
   * holds it); `get`, marks, ranked games and leaderboards work on them as on shared maps. `search` never
   * returns one, and nothing gives one before its opening.
   */
  challenges(q?: ChallengeQuery): Promise<ChallengeSummary[]>;
  rate(id: string, rating: Rating): Promise<void>;
  myRating(id: string): Promise<Rating | null>;
  report(id: string, reason: string): Promise<void>;

  /**
   * Starts a ranked game against the computer: the server picks the seed. `fixBugs`: the original games' bugs
   * to fix, any of which makes it count on the "bugs fixed" leaderboard. Refused (`invalid`, `bugFixes`): an
   * unknown fix.
   */
  startRun(mapId: string, level: AiLevel, fixBugs?: BugFixes): Promise<RunTicket>;
  /**
   * Registers a game played without the server, with the device's own seed, before it is sent; the same
   * `key` again returns the same run. Refused (`invalid`): `version` (the map changed), `tooMany` in a day.
   */
  startDeviceRun(game: DeviceRun): Promise<RunTicket>;
  /**
   * Sends the finished game; the server replays it before ranking it (`onProgress`: actions checked so far,
   * for long replays). Refused as `invalid`/`serverOlder` while the server has older rules than the game:
   * the run stays open, to be sent again. Answered `unverified` (final) when the rules changed since the
   * game and its `claim` is kept as not verified.
   */
  submitRun(sub: RunSubmission, onProgress?: (done: number, total: number) => void): Promise<RunResult>;
  /**
   * The best game of each player on a map at a level, then the not verified ones of the players without one;
   * `fixBugs`: the leaderboard of the variant with the original's bugs fixed (absent: the original's).
   */
  leaderboard(mapId: string, level: AiLevel, limit?: number, fixBugs?: boolean): Promise<LeaderboardEntry[]>;

  /** Starts a leaderboard game on a mission of the player's ROM (`aw2:147:hard`): the server picks the seed. */
  startMissionRun(missionId: string, level: AiLevel, fixBugs?: BugFixes): Promise<MissionRunTicket>;
  /** `startDeviceRun` for a mission of the player's ROM. */
  startDeviceMissionRun(game: DeviceMissionRun): Promise<MissionRunTicket>;
  /** Sends the won mission game; the server replays and scores it before ranking it (`onProgress` and refusals as `submitRun`). */
  submitMissionRun(sub: MissionRunSubmission, onProgress?: (done: number, total: number) => void): Promise<MissionRunResult>;
  /**
   * The best game of each player on a mission at a level, with the current computer player, on one
   * content of the mission (`query.mapHash`, else the one most players' ROMs give): the first
   * `query.limit`, and the signed-in player's own wherever it is. The not verified lines come last.
   */
  missionLeaderboard(missionId: string, level: AiLevel, query?: MissionBoardQuery): Promise<MissionLeaderboardEntry[]>;
  /** Keeps, as not verified, the best results the device held from before games were sent (one per mission, the best). */
  sendOldRecords(records: OldRecord[]): Promise<void>;

  /** The signed-in player's cloud saves (every slot they ever wrote). */
  listSaves(): Promise<CloudSave[]>;
  /**
   * Overwrites a slot of the signed-in player's cloud saves; null when the cloud already holds
   * this revision or a newer one (another device saved first: read the slots again and reconcile).
   */
  putSave(save: CloudSave): Promise<CloudSave | null>;

  /**
   * Sends a problem report the player asked to send ("Report a problem", then "Send"; nothing is ever
   * sent on its own): their short text and the document the game made, a JSON object (an interface
   * type too, hence `object`; `checkProblemReport` refuses anything else).
   * Signed in or not; a signed-in player's reports are erased with their account. Returns the
   * report's id, which the player can quote when writing to the project.
   */
  sendProblemReport(text: string, document: object): Promise<string>;
}

export type OnlineErrorCode = 'signedOut' | 'notFound' | 'notOwner' | 'invalid' | 'badCode' | 'network' | 'server';

export class OnlineError extends Error {
  constructor(
    readonly code: OnlineErrorCode,
    /** For "invalid": the check that failed (`validate.ts` reason, e.g. "issue.oneTeam"). */
    readonly reason?: string,
  ) {
    super(reason ? `${code}: ${reason}` : code);
  }
}

const MAX_NAME = 24;
/** Longest report reason kept (the `reports` table checks the same). */
export const MAX_REPORT = 200;

/** The signed-in player, for the calls that need one (OnlineError `signedOut` otherwise). */
export function signedIn(service: Pick<OnlineService, 'user'>): Profile {
  const p = service.user();
  if (!p) throw new OnlineError('signedOut');
  return p;
}

/** The value of a check the device runs before sending; a refusal throws as the server would answer it (`invalid`, reason). */
export function validOrThrow<T>(checked: Checked<T>): T {
  if (!checked.ok) throw new OnlineError('invalid', checked.reason);
  return checked.value;
}

/** A plausible e-mail address (the auth server has the last word). */
export function isEmail(email: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
}

/** A display name: trimmed, single spaces, 2 to 24 characters. */
export function cleanName(name: string): string | null {
  const n = name.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME);
  return n.length >= 2 ? n : null;
}

/** Leaderboard order: fewest days, then fewest units lost, then quickest. */
export function compareRuns(a: { days: number; unitsLost: number; timeMs: number }, b: { days: number; unitsLost: number; timeMs: number }): number {
  return a.days - b.days || a.unitsLost - b.unitsLost || a.timeMs - b.timeMs;
}

/** Score used for "best rated": the average of fun, balance and looks, pulled towards 3 while few people rated (Bayesian average). */
export function ratingScore(s: Pick<MapSummary, 'ratings' | 'averages'>): number {
  const marks = [s.averages.fun, s.averages.balance, s.averages.looks].filter((v): v is number => v !== null);
  if (!marks.length) return 3;
  const mean = marks.reduce((x, y) => x + y, 0) / marks.length;
  const prior = 5;
  return (mean * s.ratings + 3 * prior) / (s.ratings + prior);
}
