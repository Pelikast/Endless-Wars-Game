/**
 * Leaderboard games on the missions of the player's ROMs, on the device's side. A mission game started
 * while signed in and online, with the mission's own setup, gets its seed from the server (the ticket is
 * kept here until the game ends); its victory is then sent to the mission's leaderboard, where the server
 * replays and scores it. Offline, signed out or with a changed setup, the game is played and recorded on
 * the device as before and never sent.
 */
import { AI_LEVELS, type AiLevel } from '@awm/ai';
import { isRankedGroup, type Action } from '@awm/engine';
import { isMissionId, missionContentOf, missionHash, missionRunLevel, missionSetup, type MissionLeaderboardEntry, type MissionRunTicket, type Profile } from '@awm/online';
import type { RomMission } from '@awm/rom';
import type { GameSetup } from '../game/session.js';
import { t } from '../i18n/index.js';
import { localJson } from '../storage.js';
import { onlineErrorText, rejectedText } from '../ui/online/text.js';
import { online } from './client.js';

const TICKET_KEY = 'awm.missionRun';
/** How long Play waits for the server's seed before starting the game off the leaderboard. */
const START_TIMEOUT_MS = 8000;

const ticketStore = localJson<unknown>(TICKET_KEY);

/** Whether a mission game started now can count: signed in, and the device online. */
export type MissionRunState = 'ready' | 'signedOut' | 'offline';

function missionRunState(): MissionRunState {
  if (navigator.onLine === false) return 'offline';
  return online().user() ? 'ready' : 'signedOut';
}

/** The kept ticket, or null when there is none or it is damaged. */
function keptTicket(): MissionRunTicket | null {
  const v = ticketStore.load();
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  const level = AI_LEVELS.find((l) => l === r.level);
  const ok = typeof r.runId === 'string' && isMissionId(r.missionId) && Number.isInteger(r.seed) && Number.isInteger(r.aiRevision) && level;
  return ok
    ? { runId: r.runId as string, missionId: r.missionId as string, seed: r.seed as number, level, aiRevision: r.aiRevision as number, ...(r.fixBugs === true ? { fixBugs: true } : {}) }
    : null;
}

/**
 * The kept ticket when `setup` is the game it was handed out for (same mission, seed, revision and variant), else
 * null. A game with the luck lock switched off is a free game: no ticket is its own.
 */
export function ticketMatching(ticket: MissionRunTicket | null, setup: GameSetup): MissionRunTicket | null {
  const same = ticket && ticket.missionId === setup.mapId && ticket.seed === setup.seed && ticket.aiRevision === setup.aiRevision && !!ticket.fixBugs === !!setup.fixBugs;
  return same && !setup.luckLockOff ? ticket : null;
}

const ticketOf = (setup: GameSetup): MissionRunTicket | null => ticketMatching(keptTicket(), setup);

/** Whether a game set up as `setup` counts for its mission's leaderboard (its ticket is kept until it ends). */
export const isMissionRun = (setup: GameSetup): boolean => ticketOf(setup) !== null;

/** Rejects after `ms` (a request the network leaves hanging). */
const timeout = (ms: number) => new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms));

/**
 * The setup a game on `mission` starts with: the mission's own one with the server's seed when it counts
 * for a leaderboard (its ticket kept until the end), else `setup` unchanged.
 */
export async function rankedMissionSetup(setup: GameSetup, mission: RomMission): Promise<GameSetup> {
  // Only the missions the games score are sent so far.
  const content = isRankedGroup(mission.group) ? missionContentOf(mission) : null;
  const level = content && missionRunLevel(setup, content);
  if (!content || !level || missionRunState() !== 'ready') return setup;
  let ticket: MissionRunTicket;
  try {
    ticket = await Promise.race([online().startMissionRun(content.id, level, setup.fixBugs), timeout(START_TIMEOUT_MS)]);
  } catch {
    // No seed from the server (network, rate limit): the game is played off the leaderboard.
    return setup;
  }
  ticketStore.save(ticket);
  // The device plays the mission's full map (its dialogues too); the server replays the same game without them.
  return missionSetup({ ...content, map: setup.map }, ticket.seed, ticket.level, ticket.aiRevision, setup.cos, setup.tagCos, ticket.fixBugs);
}

/**
 * Sends a won mission game to its leaderboard when it was started with a ticket (same mission, seed and
 * revision); `report` gets the line the end window shows (sent, checked, place, refusal).
 */
export async function sendMissionRun(setup: GameSetup, log: readonly Action[], mission: RomMission, timeMs: number, report: (text: string) => void): Promise<void> {
  const ticket = ticketOf(setup);
  const content = missionContentOf(mission);
  if (!ticket || !content) return;
  ticketStore.save(null);
  report(t('online.submitting'));
  try {
    const sub = { runId: ticket.runId, mission: content, cos: setup.cos, ...(setup.tagCos ? { tagCos: setup.tagCos } : {}), actions: [...log], timeMs };
    const res = await online().submitMissionRun(sub, (done, total) => report(t('online.checking', { pct: Math.floor((100 * done) / total) })));
    if (res.ok) report(res.position ? t('online.ranked_ok', { rank: res.position }) : t('online.checked'));
    else report(res.reason === 'pending' ? t('missionBoard.tooLong') : rejectedText(res.reason));
  } catch (e) {
    report(onlineErrorText(e));
  }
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
