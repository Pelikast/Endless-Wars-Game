/**
 * A finished won game waiting on the device to reach its leaderboard: what is kept of it, how it is read
 * back, and which entries the queue holds (pure: no storage, no DOM).
 */
import { AI_LEVELS, type AiLevel } from '@awm/ai';
import { isBugFixes, readBugFixes, type Action, type BugFixes } from '@awm/engine';
import {
  checkClaim,
  checkMissionContent,
  compareMissionResults,
  compareRuns,
  isCoList,
  MAX_ACTIONS,
  type GameSetup,
  type MissionContent,
  type RunClaim,
} from '@awm/online';

interface RunCommon {
  /** UUID drawn by the device: the entry's key, and the game's name when it is registered after the fact. */
  key: string;
  /** Player signed in when the game was played (or who first sent it); null: whoever signs in next. */
  user: string | null;
  /** The server's run; null until the game is registered. */
  runId: string | null;
  /** `runId` was handed out when the game started (the server drew its seed). */
  handed: boolean;
  level: AiLevel;
  seed: number;
  aiRevision: number;
  fixBugs?: BugFixes;
  /** `RULES_REVISION` the game was started with (0: before the revisions). */
  rules: number;
  cos: (string | null)[];
  tagCos?: (string | null)[];
  actions: Action[];
  timeMs: number;
  playedAt: string;
  claim: RunClaim;
  /** Sends the server could not finish. */
  tries: number;
}

export type MissionWaitingRun = RunCommon & { kind: 'mission'; mission: MissionContent };
export type MapWaitingRun = RunCommon & { kind: 'map'; mapId: string; version: number };
export type WaitingRun = MissionWaitingRun | MapWaitingRun;

/** What a game that just ended gives its entry, whatever it was played on. */
export function playedRun(setup: GameSetup, actions: readonly Action[], end: { timeMs: number; at: Date; claim: RunClaim }) {
  return {
    key: crypto.randomUUID(),
    seed: setup.seed,
    ...(setup.fixBugs ? { fixBugs: setup.fixBugs } : {}),
    rules: setup.rulesRevision ?? 0,
    cos: setup.cos,
    ...(setup.tagCos ? { tagCos: setup.tagCos } : {}),
    actions: [...actions],
    timeMs: Math.max(0, Math.round(end.timeMs)),
    playedAt: end.at.toISOString(),
    claim: end.claim,
    tries: 0,
  };
}

/** Most games kept waiting; past it the oldest is dropped. */
const MAX_WAITING = 40;

/** Far above any revision, and within the server's column. */
const MAX_REVISION = 32767;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isText = (v: unknown, max = 120): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const isCount = (v: unknown, max = Number.MAX_SAFE_INTEGER): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;
const isAction = (v: unknown): v is Action => isObject(v) && isText(v.type, 20);

/** The fields every entry has, or null when one is missing or damaged. */
function readCommon(v: Record<string, unknown>): RunCommon | null {
  const { key, user, runId, handed, seed, aiRevision, fixBugs, rules, cos, tagCos, actions, timeMs, playedAt, tries } = v;
  const level = AI_LEVELS.find((l) => l === v.level);
  const claim = checkClaim(v.claim);
  if (!isText(key) || !(user === null || isText(user)) || !(runId === null || isText(runId)) || typeof handed !== 'boolean') return null;
  if (!level || !claim || typeof seed !== 'number' || !Number.isSafeInteger(seed) || !isCount(aiRevision, MAX_REVISION) || !isCount(rules, MAX_REVISION)) return null;
  if (!isCoList(cos) || (tagCos !== undefined && !isCoList(tagCos))) return null;
  if (!Array.isArray(actions) || actions.length > MAX_ACTIONS || !actions.every(isAction)) return null;
  if (!isCount(timeMs) || !isText(playedAt, 40) || !isCount(tries) || (fixBugs !== undefined && fixBugs !== false && !isBugFixes(fixBugs))) return null;
  const fixes = readBugFixes(fixBugs);
  return { key, user, runId, handed, level, seed, aiRevision, ...(fixes ? { fixBugs: fixes } : {}), rules, cos, ...(tagCos ? { tagCos } : {}), actions, timeMs, playedAt, claim, tries };
}

/** A stored entry, or null when it is damaged (storage is not trusted). */
export function readWaitingRun(v: unknown): WaitingRun | null {
  if (!isObject(v)) return null;
  const run = readCommon(v);
  if (!run) return null;
  if (v.kind === 'map') return isText(v.mapId) && isCount(v.version) ? { ...run, kind: 'map', mapId: v.mapId, version: v.version } : null;
  if (v.kind !== 'mission' || !isObject(v.mission) || typeof v.mission.id !== 'string') return null;
  const mission = checkMissionContent(v.mission, v.mission.id);
  return mission.ok ? { ...run, kind: 'mission', mission: mission.value } : null;
}

/**
 * The leaderboard a game competes on, for one player. Games of other rules revisions stay apart: an older one
 * may only be listed as not verified, and must not push out one the server can verify.
 */
function boardOf(r: WaitingRun): string {
  const where = r.kind === 'mission' ? r.mission.id : `${r.mapId}@${r.version}`;
  return JSON.stringify([r.kind, where, r.level, !!r.fixBugs, r.user, r.rules]);
}

/** The boards' order between two games of one board (`boardOf`): below 0 when `a` comes first. */
function compareOnBoard(a: WaitingRun, b: WaitingRun): number {
  const line = (r: WaitingRun) => ({ days: r.claim.days, unitsLost: r.claim.unitsLost, timeMs: r.timeMs, score: r.claim.score ?? null });
  return a.kind === 'mission' ? compareMissionResults(line(a), line(b)) : compareRuns(line(a), line(b));
}

/** Oldest first. */
export const byAge = (a: WaitingRun, b: WaitingRun): number => a.playedAt.localeCompare(b.playedAt);

/**
 * What the queue does with a finished game: whether it is kept, and the keys it pushes out. A game without
 * a run is only kept when it is the best of its board among those without one (a game the server handed a
 * run is always kept: its run waits for it); past `MAX_WAITING` the oldest go.
 */
export function placeRun(waiting: readonly WaitingRun[], run: WaitingRun): { add: boolean; drop: string[] } {
  const drop: string[] = [];
  if (run.runId === null) {
    const board = boardOf(run);
    const rivals = waiting.filter((w) => w.runId === null && boardOf(w) === board);
    if (rivals.some((w) => compareOnBoard(w, run) <= 0)) return { add: false, drop };
    drop.push(...rivals.map((w) => w.key));
  }
  const others = waiting.filter((w) => w.key !== run.key && !drop.includes(w.key)).sort(byAge);
  drop.push(...others.slice(0, Math.max(0, others.length + 1 - MAX_WAITING)).map((w) => w.key));
  return { add: true, drop };
}
