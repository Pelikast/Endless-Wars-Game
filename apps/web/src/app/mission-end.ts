import { isRankedGroup, missionScore, scoringPlayer, wonBy } from '@awm/engine';
import { tallyBattle } from '@awm/online';
import type { Session } from '../game/session.js';
import { sendMissionRun } from '../online/mission-runs.js';
import { recordsSaved } from './cloud-saves.js';
import { app } from './context.js';
import { keepRecord, loadRecords, recordOf } from '../records.js';
import { loadMissions } from '../rom/store.js';
import type { MissionResult } from '../ui/mission-result.js';

/**
 * A finished game of a ranked mission (campaign, training, War Room of a
 * ROM): its score, kept as the mission's record when it beats it, and sent to
 * the mission's leaderboard when the game was started for it. Null for other
 * maps and for defeats (the games give no rank then).
 */
export async function finishMission(session: Session, startedAt: number, now: Date): Promise<MissionResult | null> {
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
  const best = keepRecord(mission.id, rec);
  if (best) recordsSaved();
  // The end window shows how the leaderboard took it, while this game is still on screen.
  void sendMissionRun(setup, session.log, mission, timeMs, (text) => {
    const game = app.screens.game;
    if (game?.ctrl.session === session) game.ui.setResult(text);
  });
  return { score, result: rec, record: best ? rec : loadRecords()[mission.id] ?? rec, best };
}
