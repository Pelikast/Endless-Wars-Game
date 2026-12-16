import { isRankedGroup, missionScore, scoringPlayer, wonBy } from '@awm/engine';
import { tallyBattle } from '@awm/online';
import { nextMissionSetup } from '../game/next-mission.js';
import type { GameSession, GameSetup } from '../game/session.js';
import { sendMissionRun } from '../online/mission-runs.js';
import { recordsSaved } from './cloud-saves.js';
import { app } from './context.js';
import { keepRecord, loadRecords, recordable, recordOf } from '../records.js';
import { loadMissions } from '../rom/store.js';
import type { MissionResult } from '../ui/mission-result.js';

/**
 * A finished game of a ranked mission (campaign, training, War Room of a
 * ROM): its score, kept as the mission's record when it beats it (and the
 * setup is the mission's own, `recordable`), and sent to
 * the mission's leaderboard when the game was started for it. Null for other
 * maps and for defeats (the games give no rank then).
 */
export async function finishMission(session: GameSession, startedAt: number, now: Date): Promise<MissionResult | null> {
  const { setup, state } = session;
  const mission = (await loadMissions()).find((m) => m.id === setup.mapId);
  const rule = mission?.rank;
  if (!mission || !rule || !isRankedGroup(mission.group)) return null;
  const player = scoringPlayer(mission.game, state);
  if (!wonBy(state, player)) return null;
  const tally = tallyBattle(setup, session.log);
  const score = missionScore({ game: mission.game, group: mission.group, rule, state, tally, player });
  const timeMs = now.getTime() - startedAt;
  const rec = recordOf(score, state.day, tally.lost[player] ?? 0, timeMs, now);
  const best = recordable(setup, mission) && keepRecord(mission.id, rec);
  if (best) recordsSaved();
  // The end window shows how the leaderboard took it, while this game is still on screen.
  void sendMissionRun(setup, session.log, mission, timeMs, (text) => {
    const game = app.screens.game;
    if (game?.ctrl.session === session) game.ui.setResult(text);
  });
  return { score, result: rec, record: best ? rec : loadRecords()[mission.id] ?? rec, best };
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
  return nextMissionSetup(missions, setup, (Math.random() * 2 ** 31) | 0);
}
