import { isRankedGroup, missionScore, scoringPlayer, wonBy } from '@awm/engine';
import { tallyBattle } from '@awm/online';
import { nextMissionSetup } from '../game/next-mission.js';
import { randomSeed, type GameSession, type GameSetup } from '../game/session.js';
import { isCustomisedRun, missionTicket, missionWaitingRun } from '../online/mission-runs.js';
import { t } from '../i18n/index.js';
import { recordsSaved } from './cloud-saves.js';
import { app } from './context.js';
import { keepAndSend } from './run-queue.js';
import { keepRecord, loadRecords, recordable, recordOf } from '../records.js';
import { loadMissions } from '../rom/store.js';
import type { MissionResult } from '../ui/mission-result.js';

/** The end window shows how the leaderboard takes a game, while that game is still on screen. */
export const reportTo = (session: GameSession) => (text: string): void => {
  const game = app.screens.game;
  if (game?.ctrl.session === session) game.ui.setResult(text);
};

/**
 * A finished game of a mission of the player's ROMs. A victory with the mission's own setup is kept until
 * its leaderboard has it (campaign, training, War Room and versus maps); with a setup that counts for none,
 * the end window says so. On a ranked mission it also gets its
 * score, kept as the mission's record when it beats it (and the setup is the mission's own, `recordable`);
 * null for other maps, versus maps and defeats (the games give no rank then).
 */
export async function finishMission(session: GameSession, startedAt: number, now: Date): Promise<MissionResult | null> {
  const { setup, state } = session;
  // Before any wait: a new game would replace the kept ticket.
  const ticket = missionTicket(setup);
  const mission = (await loadMissions()).find((m) => m.id === setup.mapId);
  if (!mission) return null;
  const player = scoringPlayer(mission.game, state);
  if (!wonBy(state, player)) return null;
  const tally = tallyBattle(setup, session.log);
  const { rank: rule, group } = mission;
  const score = rule && isRankedGroup(group) ? missionScore({ game: mission.game, group, rule, state, tally, player }) : null;
  const timeMs = now.getTime() - startedAt;
  const unitsLost = tally.lost[player] ?? 0;
  const claim = { days: state.day, unitsLost, ...(score ? { score: score.total, rank: score.rank } : {}) };
  const run = missionWaitingRun(setup, session.log, mission, { timeMs, at: now, claim }, ticket);
  if (run) void keepAndSend(run, reportTo(session));
  else if (isCustomisedRun(setup, mission)) reportTo(session)(t('ranking.customEnd'));
  if (!score) return null;
  const rec = recordOf(score, state.day, unitsLost, timeMs, now, { level: run?.level, fixBugs: !!setup.fixBugs });
  const own = recordable(setup, mission);
  const best = own && keepRecord(mission.id, rec);
  if (best) recordsSaved();
  return { score, result: rec, record: best ? rec : (loadRecords()[mission.id] ?? (own ? rec : null)), best };
}

/**
 * The game "Next mission" starts after a won mission of the player's ROMs: the following
 * mission of its series at the same difficulty; null after a defeat, after the series' last
 * mission, and for maps that are no mission (the editor's, the community's).
 */
export async function followingMission(session: GameSession): Promise<GameSetup | null> {
  const { setup, state } = session;
  const missions = await loadMissions();
  const mission = missions.find((m) => m.id === setup.mapId);
  if (!mission || !wonBy(state, scoringPlayer(mission.game, state))) return null;
  return nextMissionSetup(missions, setup, randomSeed());
}
