/**
 * Leaderboard games on the missions of the player's ROMs, on the device's side. A game with the mission's
 * own setup counts: signed in and online, its seed comes from the server (the ticket is kept here until the
 * game ends), else the device draws it. Its victory waits on the device (`run-sender.ts`) until the server,
 * which replays and scores it, has answered. A changed setup is played and recorded on the device only.
 */
import { AI_LEVELS, AI_REVISION, type AiLevel } from '@awm/ai';
import { normaliseBugFixes, readBugFixes, type Action, type BugFixes } from '@awm/engine';
import { isMissionId, missionContentOf, missionHash, missionRunLevel, missionSetup, type MissionLeaderboardEntry, type MissionRunTicket, type Profile, type RunClaim } from '@awm/online';
import type { RomMission } from '@awm/rom';
import { randomSeed, type GameSetup } from '../game/session.js';
import { localJson } from '../storage.js';
import { online } from './client.js';
import { playedRun, type MissionWaitingRun } from './run-entry.js';

const TICKET_KEY = 'awm.missionRun';
/** How long Play waits for the server's seed before the device draws one. */
const START_TIMEOUT_MS = 8000;

const ticketStore = localJson<unknown>(TICKET_KEY);

/** Whether a mission game started now gets the server's seed: signed in, and the device online. */
export type MissionRunState = 'ready' | 'signedOut' | 'offline';

function missionRunState(): MissionRunState {
  if (navigator.onLine === false) return 'offline';
  return online().user() ? 'ready' : 'signedOut';
}

/** The ticket as kept: with the player it was handed to (absent in tickets kept before 0.4.0). */
type KeptTicket = MissionRunTicket & { user?: string };

/** The kept ticket, or null when there is none or it is damaged. */
function keptTicket(): KeptTicket | null {
  const v = ticketStore.load();
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  const level = AI_LEVELS.find((l) => l === r.level);
  const ok = typeof r.runId === 'string' && isMissionId(r.missionId) && Number.isInteger(r.seed) && Number.isInteger(r.aiRevision) && level;
  if (!ok) return null;
  const ticket = { runId: r.runId as string, missionId: r.missionId as string, seed: r.seed as number, level, aiRevision: r.aiRevision as number };
  const fixBugs = readBugFixes(r.fixBugs);
  return { ...ticket, ...(fixBugs ? { fixBugs } : {}), ...(typeof r.user === 'string' ? { user: r.user } : {}) };
}

/** The fixes as a text two games can be compared by. */
const fixesKey = (fixBugs: BugFixes | undefined) => JSON.stringify(normaliseBugFixes(fixBugs) ?? null);

/**
 * The kept ticket when `setup` is the game it was handed out for (same mission, seed, revision and fixes), else
 * null. A game with the luck lock switched off or changed match rules is a free game: no ticket is its own.
 */
export function ticketMatching<T extends MissionRunTicket>(ticket: T | null, setup: GameSetup): T | null {
  const same = ticket && ticket.missionId === setup.mapId && ticket.seed === setup.seed && ticket.aiRevision === setup.aiRevision && fixesKey(ticket.fixBugs) === fixesKey(setup.fixBugs);
  return same && !setup.luckLockOff && !setup.customRules ? ticket : null;
}

/** The server's ticket of the game set up as `setup`, if it has one. */
export const missionTicket = (setup: GameSetup): KeptTicket | null => ticketMatching(keptTicket(), setup);

/** Whether a game set up as `setup` holds a server's run on its mission's leaderboard. */
export const isMissionRun = (setup: GameSetup): boolean => missionTicket(setup) !== null;

/** Drops the kept ticket of the run `runId`, once its game waits in the queue (a newer game's ticket stays). */
export function forgetTicket(runId: string): void {
  if (keptTicket()?.runId === runId) ticketStore.save(null);
}

/** Rejects after `ms` (a request the network leaves hanging). */
const timeout = (ms: number) => new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms));

/** The server's ticket for a game starting now, kept for its end; null when none came. */
async function serverTicket(missionId: string, level: AiLevel, fixBugs: BugFixes | undefined): Promise<MissionRunTicket | null> {
  const user = online().user()?.id;
  if (!user || missionRunState() !== 'ready') return null;
  try {
    const ticket = await Promise.race([online().startMissionRun(missionId, level, fixBugs), timeout(START_TIMEOUT_MS)]);
    ticketStore.save({ ...ticket, user });
    return ticket;
  } catch {
    // No seed from the server (network, rate limit): the device draws one, as signed out.
    return null;
  }
}

/**
 * The setup a game on `mission` starts with: when it counts for a leaderboard, the mission's own one, with the
 * server's seed or else the device's; a changed setup is returned unchanged.
 */
export async function rankedMissionSetup(setup: GameSetup, mission: RomMission): Promise<GameSetup> {
  const content = missionContentOf(mission);
  const level = content && missionRunLevel(setup, content);
  if (!content || !level) return setup;
  const ticket = await serverTicket(content.id, level, setup.fixBugs);
  // The device plays the mission's full map (its dialogues too), with the COs a versus map is ranked with;
  // the server replays the same game without the ROM's texts.
  const full = { ...content, map: { ...setup.map, players: content.map.players } };
  return ticket
    ? missionSetup(full, ticket.seed, ticket.level, ticket.aiRevision, setup.cos, setup.tagCos, ticket.fixBugs)
    : missionSetup(full, randomSeed(), level, AI_REVISION, setup.cos, setup.tagCos, setup.fixBugs);
}

/** The leaderboard a game on `mission` set up as `setup` plays for; null when it counts for none (a changed setup). */
export function missionBoard(setup: GameSetup, mission: RomMission) {
  const content = missionContentOf({ ...mission, map: setup.map });
  const level = content && missionRunLevel(setup, content);
  return content && level ? { content, level } : null;
}

/** Whether `mission` has a leaderboard that a game set up as `setup` does not count for: a customised game. */
export const isCustomisedRun = (setup: GameSetup, mission: RomMission): boolean => missionContentOf(mission) !== null && missionBoard(setup, mission) === null;

/**
 * What a won mission game leaves to send, as it was played; null when it counts for no leaderboard.
 * `ticket`: the server's run it was started with (read as soon as the game ends: the next game replaces it).
 */
export function missionWaitingRun(
  setup: GameSetup,
  log: readonly Action[],
  mission: RomMission,
  end: { timeMs: number; at: Date; claim: RunClaim },
  ticket: KeptTicket | null,
): MissionWaitingRun | null {
  const board = missionBoard(setup, mission);
  if (!board) return null;
  const { content, level } = board;
  return {
    ...playedRun(setup, log, end),
    kind: 'mission',
    mission: content,
    level,
    aiRevision: setup.aiRevision ?? AI_REVISION,
    runId: ticket?.runId ?? null,
    handed: !!ticket,
    user: ticket?.user ?? online().user()?.id ?? null,
  };
}

/** What the campaign screen shows of the missions' leaderboards. */
export interface MissionBoards {
  state(): MissionRunState;
  me(): Profile | null;
  /** The leaderboard of a mission as the player's ROM gives it (a few maps differ between the versions of a game); `fixBugs`: the variant's own. */
  leaderboard(mission: RomMission, level: AiLevel, fixBugs?: boolean): Promise<MissionLeaderboardEntry[]>;
}

export const missionBoards = (): MissionBoards => ({
  state: missionRunState,
  me: () => online().user(),
  leaderboard: async (mission, level, fixBugs = false) => {
    const content = missionContentOf(mission);
    return online().missionLeaderboard(mission.id, level, { ...(content ? { mapHash: await missionHash(content) } : {}), ...(fixBugs ? { fixBugs } : {}) });
  },
});
