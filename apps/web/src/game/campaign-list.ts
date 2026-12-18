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

/**
 * The hard campaign in the order the game plays it. AW2 stores its Orange Star replacement missions
 * (the Advance Campaign's) after the last chapter, but the game plays them first: each army's missions
 * take the place of the same army in the normal campaign, whose order is the table's. Ids keep the
 * table index, so saved progress is unaffected.
 */
function inPlayOrder(list: RomMission[], normal: RomMission[]): RomMission[] {
  const armies: string[] = [];
  for (const m of normal) if (m.chapter && !armies.includes(m.chapter)) armies.push(m.chapter);
  const place = (m: RomMission) => (m.chapter ? armies.indexOf(m.chapter) : -1);
  // An army the normal campaign lacks, or a mission without one, keeps the table order.
  if (list.some((m) => place(m) < 0)) return list;
  return [...list].sort((a, b) => place(a) - place(b) || a.index - b.index);
}

/** The missions of one series in table order (the hard campaign in play order); `hard` picks the difficulty when the series has both. */
export function missionsOf(missions: RomMission[], game: GameId, group: MissionGroup, hard: boolean): RomMission[] {
  const list = missions.filter((m) => m.game === game && m.group === group).sort((a, b) => a.index - b.index);
  if (!bothLevels(list)) return list;
  const normal = list.filter((m) => !m.hard);
  return hard ? inPlayOrder(list.filter((m) => m.hard), normal) : normal;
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
