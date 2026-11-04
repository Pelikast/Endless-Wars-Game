import { missionScore, scoringPlayer, tallyBattle } from '../game/mission-score.js';
import type { Session } from '../game/session.js';
import { recordsSaved } from './cloud-saves.js';
import { keepRecord, loadRecords, recordOf } from '../records.js';
import { loadMissions } from '../rom/store.js';
import type { MissionResult } from '../ui/mission-result.js';

/**
 * A finished game of a ranked mission (campaign, training, War Room of a
 * ROM): its score, kept as the mission's record when it beats it. Null for
 * other maps and for defeats (the games give no rank then).
 */
export async function finishMission(session: Session, startedAt: number, now: Date): Promise<MissionResult | null> {
  const { setup, state } = session;
  const mission = (await loadMissions()).find((m) => m.id === setup.mapId);
  const rule = mission?.rank;
  if (!mission || !rule) return null;
  const player = scoringPlayer(mission.game, state);
  const me = state.players[player];
  if (!me || me.defeated || state.winnerTeam !== me.team) return null;
  const tally = tallyBattle(setup, session.log);
  const score = missionScore({ game: mission.game, group: mission.group, rule, state, tally, player });
  const rec = recordOf(score, state.day, tally.lost[player] ?? 0, now.getTime() - startedAt, now);
  const best = keepRecord(mission.id, rec);
  if (best) recordsSaved();
  return { score, result: rec, record: best ? rec : loadRecords()[mission.id] ?? rec, best };
}
