/**
 * How the campaign screen sorts the missions of the player's ROMs: game →
 * series (campaign, training, War Room...) → numbered missions, the hard
 * campaign being a switch on its series rather than a second list.
 */
import { GAMES, type GameId } from '@awm/engine';
import type { MissionGroup, RomMission } from '@awm/rom';

const SERIES: MissionGroup[] = ['campaign', 'training', 'warRoom', 'versus', 'design'];

export interface Series {
  group: MissionGroup;
  /** Missions in the series (normal difficulty when it has both). */
  count: number;
  /** True when the series has a hard version of its missions. */
  hard: boolean;
}

/** Games with missions, in the games' order. */
export const campaignGames = (missions: RomMission[]): GameId[] => GAMES.filter((g) => missions.some((m) => m.game === g));

const bothLevels = (list: RomMission[]) => list.some((m) => m.hard) && list.some((m) => !m.hard);

/** The missions of one series in table order; `hard` picks the difficulty when the series has both. */
export function missionsOf(missions: RomMission[], game: GameId, group: MissionGroup, hard: boolean): RomMission[] {
  const list = missions.filter((m) => m.game === game && m.group === group).sort((a, b) => a.index - b.index);
  return bothLevels(list) ? list.filter((m) => m.hard === hard) : list;
}

export function seriesOf(missions: RomMission[], game: GameId): Series[] {
  return SERIES.flatMap((group) => {
    const list = missions.filter((m) => m.game === game && m.group === group);
    return list.length ? [{ group, count: missionsOf(list, game, group, false).length, hard: bothLevels(list) }] : [];
  });
}
