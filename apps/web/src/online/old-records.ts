/**
 * The mission records set before version 0.4.0 (no level: their games were not sent) go to the leaderboards
 * once, as not verified, for the first player who signs in on the device.
 */
import { isMissionId, type OldRecord, type OnlineService } from '@awm/online';
import type { Records } from '../records.js';
import { localJson } from '../storage.js';

/** The records sent so far: mission id → the record's `at`. */
const sentStore = localJson<unknown>('awm-old-records');

/** Most records sent in one go; the rest go the next time. */
const MAX_AT_ONCE = 1000;

function sentRecords(): Record<string, unknown> {
  const v = sentStore.load();
  return v && typeof v === 'object' && !Array.isArray(v) ? { ...v } : {};
}

const oldRecordsOf = (records: Records, sent: Readonly<Record<string, unknown>>): OldRecord[] =>
  Object.entries(records)
    .filter(([id, r]) => !r.level && isMissionId(id) && sent[id] !== r.at)
    .slice(0, MAX_AT_ONCE)
    .map(([missionId, { score, rank, days, unitsLost, timeMs, at }]) => ({ missionId, score, rank, days, unitsLost, timeMs, at }));

export async function sendOldRecords(service: Pick<OnlineService, 'user' | 'sendOldRecords'>, records: Records): Promise<void> {
  if (!service.user()) return;
  const due = oldRecordsOf(records, sentRecords());
  if (!due.length) return;
  try {
    await service.sendOldRecords(due);
  } catch {
    // Offline or the server busy: nothing is marked, the next start or sign-in sends them.
    return;
  }
  sentStore.save({ ...sentRecords(), ...Object.fromEntries(due.map((r) => [r.missionId, r.at])) });
}
