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

/** A series of a game, with the difficulty it was last played at. */
export interface Place {
  game: GameId;
  group: MissionGroup;
  hard: boolean;
}

/**
 * Where the campaign screen opens: the series list of the game last played (else the first game),
 * the cursor on the series last played (else the first). Opening on the series rather than inside
 * one keeps the War Room and versus maps in sight of a player who only plays the campaign.
 */
export function openingOn(missions: RomMission[], last: Place | null): { game: GameId | null; group: MissionGroup; hard: boolean; cursor: number } {
  const games = campaignGames(missions);
  const place = last && games.includes(last.game) ? last : null;
  const game = place?.game ?? games[0] ?? null;
  const series = game ? seriesOf(missions, game) : [];
  const found = series.findIndex((s) => s.group === place?.group);
  const cursor = Math.max(0, found);
  const chosen = series[cursor];
  return { game, group: chosen?.group ?? 'campaign', hard: !!(found >= 0 && chosen?.hard && place?.hard), cursor };
}
