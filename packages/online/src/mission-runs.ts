import { applyAction, bugFixesFit, missionScore, scoringPlayer, startTally, tallyEvents, unitOwners, wonBy, type Action, type BattleTally, type BugFixes, type MissionScore, type Rank } from '@awm/engine';
import type { AiLevel } from '@awm/ai';
import type { RunClaim } from './claims.js';
import { fogTrap, startGame, type GameSetup } from './game.js';
import { boardLevels, checkMissionCos, missionSetup, type MissionContent } from './missions.js';
import type { Profile } from './types.js';
import { checkRunInputs, errorText, replayRanked, type Checked, type ReplayOptions, type RunCheckpoint, type RunVariant } from './validate.js';

/**
 * Ranked games on the missions of the players' ROMs: the ticket the server
 * hands out (its seed), what the device sends at the end, and the replay that
 * scores it with the games' own formulas (`@awm/engine` score.ts), on the
 * server as on the device.
 */

/** A leaderboard game on a mission, handed out by the server: the seed is chosen there. */
export interface MissionRunTicket {
  runId: string;
  missionId: string;
  seed: number;
  level: AiLevel;
  /** The computer player's revision the game is played and checked with (AI_REVISION of @awm/ai). */
  aiRevision: number;
  /** The original games' bugs the run has fixed, any of which puts it on the "bugs fixed" leaderboard. Absent: the original. */
  fixBugs?: BugFixes;
}

/** A won mission game sent to its leaderboard. */
export interface MissionRunSubmission {
  runId: string;
  /** The mission as this device's ROM gives it (checked and hashed by the server, never kept). */
  mission: MissionContent;
  cos: (string | null)[];
  tagCos?: (string | null)[];
  actions: Action[];
  /** Time the player spent, as measured on the device (the last tie-break, never the score). */
  timeMs: number;
  /** `RULES_REVISION` the game was started with (absent: a client older than the revisions). */
  rules?: number;
  /** What the device found at the end, kept if the rules changed since and the replay refuses the game (`refusal`). */
  claim?: RunClaim;
}

/**
 * A mission game started without the server (signed out or offline): the device drew its seed. `key`, a
 * UUID of the device's, names it: the same key is the same run.
 */
export interface DeviceMissionRun {
  key: string;
  missionId: string;
  level: AiLevel;
  seed: number;
  aiRevision: number;
  fixBugs?: BugFixes;
  playedAt: string;
}

/** A mission's best result kept on a device from before version 0.4.0, without its game nor level: never verifiable. */
export interface OldRecord {
  missionId: string;
  score: number;
  rank: Rank;
  days: number;
  unitsLost: number;
  timeMs: number;
  at: string;
}

/** How a mission game ended. */
interface MissionOutcome {
  won: boolean;
  days: number;
  unitsLost: number;
}

/** A mission game's result, as the server's replay finds it: with the games' score where they rank the mission, none on a versus map. */
export type MissionRunScore = MissionOutcome & (MissionScore | Partial<Record<keyof MissionScore, undefined>>);

/** `position`: the player's place on the leaderboard (null when not among the first hundred). */
export type MissionRunResult = { ok: true; score: MissionRunScore; position: number | null } | { ok: false; reason: string; done?: number; total?: number };

/** Which part of a mission's leaderboard is asked for. */
export interface MissionBoardQuery {
  /** How many of the best are returned (20 when absent); the signed-in player's own place always comes too. */
  limit?: number;
  /**
   * `missionHash` of the mission as the asker's ROM gives it: a few missions differ between the
   * versions of a game (two War Room maps of the European Dual Strike), and each content has its own
   * leaderboard. Absent: the content most players have.
   */
  mapHash?: string;
  /** true: the leaderboard of the games played with the original's bugs fixed; absent: the original's. */
  fixBugs?: boolean;
}

/** One player's best game on a mission at one level. */
export interface MissionLeaderboardEntry {
  position: number;
  player: Profile;
  /** null on a versus map. */
  score: number | null;
  rank: Rank | null;
  days: number;
  unitsLost: number;
  timeMs: number;
  at: string;
  /** false: the result as the device claimed it, never replayed by the server (shown after every verified one). */
  verified: boolean;
}

/** Where a mission replay stopped on its deadline: the score's counts go with the game (the server keeps only their hash). */
export interface MissionCheckpoint extends RunCheckpoint {
  tally: BattleTally;
}

export type MissionRunCheck = Checked<MissionRunScore> | { ok: false; reason: 'timeout'; checkpoint: MissionCheckpoint };

/** Leaderboard order, as the device's records: higher score (none on a versus map), then fewer days, fewer units lost, less time. */
export function compareMissionResults(a: Pick<MissionLeaderboardEntry, 'score' | 'days' | 'unitsLost' | 'timeMs'>, b: Pick<MissionLeaderboardEntry, 'score' | 'days' | 'unitsLost' | 'timeMs'>): number {
  return (b.score ?? 0) - (a.score ?? 0) || a.days - b.days || a.unitsLost - b.unitsLost || a.timeMs - b.timeMs;
}

/** Replays a game's actions to count what the score needs. */
export function tallyBattle(setup: GameSetup, log: readonly Action[]): BattleTally {
  const { rules, state } = startGame(setup);
  const tally = startTally(state);
  for (const a of log) {
    const owners = unitOwners(state);
    tallyEvents(tally, owners, applyAction(state, rules, fogTrap(state, rules, a).action), state);
  }
  return tally;
}

/**
 * Replays a submitted mission game (`replayRanked`: every move legal, every computer move the AI's own) on
 * the mission's setup (`missionSetup`) and scores it as the mission's game does (a versus map: no score).
 */
export function verifyMissionRun(
  c: MissionContent,
  seed: number,
  level: AiLevel,
  aiRevision: number,
  sub: Pick<MissionRunSubmission, 'cos' | 'tagCos' | 'actions'>,
  opts: Omit<ReplayOptions, 'from'> & RunVariant & { from?: MissionCheckpoint } = {},
): MissionRunCheck {
  const bad = checkRunInputs(level, aiRevision, sub);
  if (bad) return { ok: false, reason: bad };
  if (!boardLevels(c.group).includes(level)) return { ok: false, reason: 'level' };
  if (!bugFixesFit(opts.fixBugs, c.game)) return { ok: false, reason: 'bugFixes' };
  const setup = missionSetup(c, seed, level, aiRevision, sub.cos, sub.tagCos, opts.fixBugs);
  if (!checkMissionCos(c, setup)) return { ok: false, reason: 'co' };
  let tally: BattleTally;
  try {
    tally = opts.from?.tally ?? startTally(startGame(setup).state);
  } catch (e) {
    return { ok: false, reason: 'setup', detail: errorText(e) };
  }
  const r = replayRanked(setup, level, aiRevision, sub.actions, opts, (owners, events, state) => tallyEvents(tally, owners, events, state));
  if (!r.ok) return 'checkpoint' in r ? { ok: false, reason: 'timeout', checkpoint: { ...r.checkpoint, tally } } : r;
  const state = r.value;
  const player = scoringPlayer(c.game, state);
  const outcome = { won: wonBy(state, player), days: state.day, unitsLost: tally.lost[player] ?? 0 };
  if (c.group === 'versus') return { ok: true, value: outcome };
  const score = missionScore({ game: c.game, group: c.group, rule: c.rank, state, tally, player });
  return { ok: true, value: { ...score, ...outcome } };
}
