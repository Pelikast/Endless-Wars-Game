/**
 * The podiums of the campaign screen's preview: a mission's leaderboard is asked for once the cursor has
 * rested on it, and its answer kept as long as the screen.
 */
import type { AiLevel } from '@awm/ai';
import type { MissionLeaderboardEntry } from '@awm/online';
import type { RomMission } from '@awm/rom';
import type { MissionBoards } from '../../online/mission-runs.js';
import { onlineErrorText } from '../online/text.js';

/** How long the cursor stays on a mission before its leaderboard is asked for: walking down the list asks nothing. */
const REST_MS = 250;

/** The entries, null while they are awaited, or why they did not come. */
export type PodiumEntries = readonly MissionLeaderboardEntry[] | string | null;

export class MissionPodiums {
  private readonly answers = new Map<string, MissionLeaderboardEntry[]>();
  private readonly pending = new Set<string>();
  /** The board under the cursor. */
  private wanted = '';
  /** Its failure, kept only while the cursor stays: coming back asks again. */
  private failure: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private gone = false;

  /** `arrived`: the board under the cursor has its answer, to be drawn. */
  constructor(
    private readonly boards: Pick<MissionBoards, 'leaderboard'>,
    private readonly arrived: () => void,
  ) {}

  /** What is known of the board of the mission under the cursor, asked for if need be. */
  show(mission: RomMission, level: AiLevel, fixBugs: boolean): PodiumEntries {
    const key = `${mission.id}|${level}|${fixBugs}`;
    if (key !== this.wanted) {
      this.leave();
      this.wanted = key;
      if (!this.answers.has(key) && !this.pending.has(key)) this.timer = setTimeout(() => void this.ask(key, mission, level, fixBugs), REST_MS);
    }
    return this.answers.get(key) ?? this.failure;
  }

  /** The cursor is on no mission any more. */
  leave(): void {
    clearTimeout(this.timer);
    this.wanted = '';
    this.failure = null;
  }

  destroy(): void {
    this.gone = true;
    this.leave();
  }

  private async ask(key: string, mission: RomMission, level: AiLevel, fixBugs: boolean): Promise<void> {
    this.pending.add(key);
    try {
      this.answers.set(key, await this.boards.leaderboard(mission, level, fixBugs));
    } catch (e) {
      if (key === this.wanted) this.failure = onlineErrorText(e);
    }
    this.pending.delete(key);
    if (!this.gone && key === this.wanted) this.arrived();
  }
}
