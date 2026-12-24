/**
 * What a `LocalService` does with what a device sends after the fact, as the server's functions do: games
 * played without it (`start_device_run`) and records from before games were sent (`submit_old_records`).
 */
import { checkClaim } from './claims.js';
import type { StoredGame } from './local-data.js';
import { compareMissionResults, type OldRecord } from './mission-runs.js';
import { isMissionId } from './missions.js';
import { OnlineError } from './service.js';
import { isInt } from './validate.js';

/** Device games a player registers in a day, maps and missions counted apart. */
const MAX_DEVICE_GAMES = 100;
const DAY_MS = 24 * 3600_000;
/** Longest time kept, the column's. */
const MAX_TIME_MS = 2 ** 31 - 1;

/** The player's run registered under `key`, if any. */
export function deviceRunOf<R extends StoredGame>(runs: Record<string, R>, user: string, key: string): R | undefined {
  return Object.values(runs).find((r) => r.user === user && r.deviceKey === key);
}

/** OnlineError `tooMany` once the player registered a day's worth of games. */
export function checkDeviceQuota(runs: Record<string, StoredGame>, user: string, now: string): void {
  const since = new Date(Date.parse(now) - DAY_MS).toISOString();
  const today = Object.values(runs).filter((r) => r.user === user && (r.registeredAt ?? '') > since);
  if (today.length >= MAX_DEVICE_GAMES) throw new OnlineError('invalid', 'tooMany');
}

/** A date a device gives: never in the future, now when it cannot be read. */
export function deviceDate(at: string, now: string): string {
  const t = Date.parse(at);
  return Number.isFinite(t) && t <= Date.parse(now) ? new Date(t).toISOString() : now;
}

/** An old record with every field in range and a mission the boards know, else null. */
function checkOldRecord(r: OldRecord, now: string): OldRecord | null {
  const claim = checkClaim({ days: r.days, unitsLost: r.unitsLost, score: r.score, rank: r.rank });
  if (!claim || claim.score === undefined || claim.rank === undefined) return null;
  if (!isMissionId(r.missionId) || !isInt(r.timeMs, 0, MAX_TIME_MS) || Number.isNaN(Date.parse(r.at))) return null;
  const { days, unitsLost, score, rank } = claim;
  return { missionId: r.missionId, score, rank, days, unitsLost, timeMs: r.timeMs, at: deviceDate(r.at, now) };
}

/** Keeps each valid record that beats the one `kept` for its mission; an invalid one is skipped, never the others. */
export function keepOldRecords(kept: Record<string, OldRecord>, records: readonly OldRecord[], now: string): void {
  for (const record of records) {
    const r = checkOldRecord(record, now);
    const old = r && kept[r.missionId];
    if (r && (!old || compareMissionResults(r, old) < 0)) kept[r.missionId] = r;
  }
}
