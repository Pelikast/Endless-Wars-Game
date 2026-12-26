/**
 * Ranked games on community maps, on the device's side: the ticket a game starts with (the server's, or this
 * device's own when signed out or offline) and what its end leaves to send.
 */
import { AI_REVISION, type AiLevel } from '@awm/ai';
import { normaliseBugFixes, playerAt, type Action, type BugFixes, type GameState } from '@awm/engine';
import { OnlineError, rankedSetup, type PublishedMap, type RunTicket } from '@awm/online';
import { randomSeed, type GameSetup } from '../game/session.js';
import { online, type RankedGame } from './client.js';
import { playedRun, type MapWaitingRun } from './run-entry.js';

/** True for a failure that only says the server cannot be asked now. */
export const isUnreachable = (e: unknown): boolean => e instanceof OnlineError && (e.code === 'network' || e.code === 'signedOut');

/** The server's ticket for the signed-in player; null when nobody is signed in or it cannot be reached. */
async function serverTicket(mapId: string, level: AiLevel, fixBugs: BugFixes | undefined): Promise<RunTicket | null> {
  if (!online().user()) return null;
  try {
    return await online().startRun(mapId, level, fixBugs);
  } catch (e) {
    if (isUnreachable(e)) return null;
    throw e;
  }
}

/**
 * A ranked game starting on a map: its setup and what is kept of it until it ends. On a challenge of the
 * day the map fixes the COs and the original variant, whatever is asked (the server's replay refuses else).
 * `wanted`: the original games' bugs to fix.
 */
export async function startMapRun(
  m: Pick<PublishedMap, 'id' | 'version' | 'map' | 'dailyOn'>,
  level: AiLevel,
  chosen: string | null,
  wanted: BugFixes | undefined,
): Promise<{ setup: GameSetup; ranked: RankedGame }> {
  const own = m.dailyOn ? m.map.players[0] : undefined;
  const co = m.dailyOn ? own?.co ?? null : chosen;
  const fixBugs = m.dailyOn ? undefined : normaliseBugFixes(wanted, m.map.rules.base);
  const handed = await serverTicket(m.id, level, fixBugs);
  const ticket = handed ?? { runId: '', mapId: m.id, version: m.version, seed: randomSeed(), level, aiRevision: AI_REVISION, ...(fixBugs ? { fixBugs } : {}) };
  const user = online().user()?.id;
  const ranked: RankedGame = { ticket, startedAt: Date.now(), ...(user ? { user } : {}), ...(handed ? {} : { device: true }), ...(m.dailyOn ? { dailyOn: m.dailyOn } : {}) };
  const setup = rankedSetup(`online:${m.id}`, m.map, ticket.seed, level, ticket.aiRevision, [co], own ? [own.tagCo ?? null] : undefined, ticket.fixBugs);
  return { setup, ranked };
}

/** What a finished ranked game leaves to send; null for a defeat, which counts for no leaderboard. */
export function mapWaitingRun(setup: GameSetup, log: readonly Action[], state: GameState, ranked: RankedGame, at: Date): MapWaitingRun | null {
  if (state.winnerTeam !== playerAt(state, 0).team) return null;
  const { ticket, startedAt, device } = ranked;
  const claim = { days: state.day, unitsLost: state.stats.unitsLost[0] ?? 0 };
  return {
    ...playedRun(setup, log, { timeMs: at.getTime() - startedAt, at, claim }),
    kind: 'map',
    mapId: ticket.mapId,
    version: ticket.version,
    level: ticket.level,
    aiRevision: ticket.aiRevision,
    runId: device ? null : ticket.runId,
    handed: !device,
    user: ranked.user ?? online().user()?.id ?? null,
  };
}
