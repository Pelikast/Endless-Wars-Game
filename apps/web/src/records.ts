import { isRankedGroup, RANKS, type MissionScore, type Rank } from '@awm/engine';
import { compareMissionResults, missionContentOf, missionRunLevel, type GameSetup, type MissionSource } from '@awm/online';
import { localJson } from './storage.js';

/** A mission's best result on this device. */
export interface MissionRecord {
  rank: Rank;
  /** The game's total (speed, power, technique). */
  score: number;
  speed: number;
  power: number;
  technique: number;
  days: number;
  unitsLost: number;
  /** Time from the start of the game to the victory, in ms. */
  timeMs: number;
  /** When it was set (ISO date). */
  at: string;
}

/** Best results per mission id (`aw2:140:hard`), kept on this device only. */
export type Records = Record<string, MissionRecord>;

const store = localJson<unknown>('awm.records');

const NUMBERS = ['score', 'speed', 'power', 'technique', 'days', 'unitsLost', 'timeMs'] as const;
const count = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** One stored record, or null when it is damaged or from an unknown format. */
function readRecord(v: unknown): MissionRecord | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  const rank = RANKS.find((k) => k === r.rank);
  if (!rank || typeof r.at !== 'string' || !NUMBERS.every((k) => count(r[k]))) return null;
  const n = (k: (typeof NUMBERS)[number]) => r[k] as number;
  return { rank, score: n('score'), speed: n('speed'), power: n('power'), technique: n('technique'), days: n('days'), unitsLost: n('unitsLost'), timeMs: n('timeMs'), at: r.at };
}

/** The records kept on this device; damaged entries are left out. */
export function parseRecords(raw: unknown): Records {
  if (!raw || typeof raw !== 'object') return {};
  // fromEntries defines own keys: an id like "__proto__" cannot reach the prototype.
  const entries = Object.entries(raw).map(([id, v]) => [id, readRecord(v)] as const);
  return Object.fromEntries(entries.filter((e): e is readonly [string, MissionRecord] => e[1] !== null));
}

export const loadRecords = (): Records => parseRecords(store.load());

/** Replaces the device's records (with a cloud save's or a save file's, already merged with these). */
export const saveRecords = (all: Records): void => store.save(all);

/** Whether `a` beats `b`: higher score, then fewer days, fewer units lost, less time. */
export function beats(a: MissionRecord, b: MissionRecord): boolean {
  return compareMissionResults(a, b) < 0;
}

/** A victory's record. */
export function recordOf(score: MissionScore, days: number, unitsLost: number, timeMs: number, at: Date): MissionRecord {
  const { rank, total, speed, power, technique } = score;
  return { rank, score: total, speed, power, technique, days, unitsLost, timeMs: Math.max(0, Math.round(timeMs)), at: at.toISOString() };
}

/**
 * Whether a game set up as `setup` may be the mission's record: the mission as its game sets it
 * (its computer armies at one level, the COs it allows), as for its leaderboard. Changed in
 * Advanced options (an enemy played by hand can resign), the result shows its score but is not kept.
 */
export function recordable(setup: GameSetup, mission: MissionSource): boolean {
  // A versus map has a leaderboard but no score: no record of its own here.
  const content = isRankedGroup(mission.group) ? missionContentOf(mission) : null;
  return content !== null && missionRunLevel(setup, content) !== null;
}

/** Keeps `rec` when it beats the mission's record; returns whether it is the new best. */
export function keepRecord(id: string, rec: MissionRecord): boolean {
  const all = loadRecords();
  const old = all[id];
  if (old && !beats(rec, old)) return false;
  saveRecords({ ...all, [id]: rec });
  return true;
}
