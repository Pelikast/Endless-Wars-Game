/** What a `LocalService` keeps on the device (the `awm-online-local` entry of the app): plain JSON, fields only ever added. */
import type { MapDef } from '@awm/engine';
import type { RunClaim } from './claims.js';
import type { MissionRunScore, MissionRunTicket, OldRecord } from './mission-runs.js';
import type { CloudSave } from './saves.js';
import type { MapMeta, Profile, Rating, RunScore, RunTicket } from './types.js';

export interface StoredMap {
  id: string;
  /** null once the author deleted their account (the map stays, with no author). */
  owner: string | null;
  meta: MapMeta;
  map: MapDef;
  version: number;
  createdAt: string;
  updatedAt: string;
  /** A challenge of the day ('YYYY-MM-DD'), with no owner (absent: a shared map). */
  dailyOn?: string;
}

/** A started game, whatever it is played on: who plays it, how it ended and where it came from. */
export interface StoredGame {
  user: string;
  /** `unverified`: refused because the rules changed since it was started; its `claim` is kept. */
  status: 'started' | 'verified' | 'rejected' | 'unverified';
  timeMs?: number;
  at?: string;
  claim?: RunClaim;
  /** Games the device registered (`startDeviceRun`): their key, when they were registered and when they were played. */
  deviceKey?: string;
  registeredAt?: string;
  playedAt?: string;
}

export type StoredRun = RunTicket & StoredGame & { score?: RunScore };

export type StoredMissionRun = MissionRunTicket &
  StoredGame & {
    /** `missionHash` of the mission it was played on. */
    hash?: string;
    score?: MissionRunScore;
  };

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
  /** Best results from before games were sent, per user id then per mission id. */
  oldRecords?: Record<string, Record<string, OldRecord>>;
}

export interface LocalStorageLike {
  load(): LocalData | null;
  save(d: LocalData): void;
}
