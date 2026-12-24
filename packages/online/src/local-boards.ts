/**
 * The leaderboards of a `LocalService`, as the server's `leaderboard` and `mission_leaderboard` answer them:
 * one line per player, the not verified ones after every verified one and only for a player without any.
 */
import { AI_REVISION, type AiLevel } from '@awm/ai';
import type { LocalData, StoredMissionRun, StoredRun } from './local-data.js';
import { compareMissionResults, type MissionBoardQuery, type MissionLeaderboardEntry } from './mission-runs.js';
import { compareRuns } from './service.js';
import type { LeaderboardEntry, Profile } from './types.js';

type Line = Omit<LeaderboardEntry, 'rank'>;
type MissionLine = Omit<MissionLeaderboardEntry, 'position'>;

/** Each player's best line, in board order. */
function ranked<L extends { player: Profile; verified: boolean }>(lines: readonly L[], compare: (a: L, b: L) => number): L[] {
  const order = (a: L, b: L) => Number(b.verified) - Number(a.verified) || compare(a, b);
  const best = new Map<string, L>();
  for (const line of lines) {
    const cur = best.get(line.player.id);
    if (!cur || order(line, cur) < 0) best.set(line.player.id, line);
  }
  return [...best.values()].sort(order);
}

const profileOf = (d: LocalData, id: string): Profile => ({ id, name: d.profiles[id]?.name ?? '?' });

/** A won game's line, from the replay's score or from the claim of a game kept as not verified. */
function lineOf(d: LocalData, r: StoredRun | StoredMissionRun) {
  const verified = r.status === 'verified';
  const result = verified ? (r.score?.won ? r.score : undefined) : r.status === 'unverified' ? r.claim : undefined;
  return result ? { player: profileOf(d, r.user), days: result.days, unitsLost: result.unitsLost, timeMs: r.timeMs ?? 0, at: r.playedAt ?? r.at ?? '', verified } : null;
}

/** The first `limit` lines of a shared map's board, on the map's current version. */
export function mapBoard(d: LocalData, mapId: string, level: AiLevel, limit: number, fixBugs: boolean): LeaderboardEntry[] {
  const m = d.maps[mapId];
  if (!m) return [];
  const lines: Line[] = [];
  for (const r of Object.values(d.runs)) {
    if (r.mapId !== mapId || r.level !== level || r.version !== m.version || !!r.fixBugs !== fixBugs) continue;
    const line = lineOf(d, r);
    if (line) lines.push(line);
  }
  return ranked(lines, compareRuns)
    .slice(0, limit)
    .map((line, i) => ({ ...line, rank: i + 1 }));
}

/**
 * The mission as the asker's ROM gives it, else as most players' ROMs give it: players per hash over the
 * verified games of every variant; equal counts: the content verified first.
 */
function commonContent(runs: readonly StoredMissionRun[]): string | undefined {
  const contents = new Map<string, { users: Set<string>; first: string }>();
  for (const r of runs) {
    if (r.status !== 'verified' || !r.hash) continue;
    const c = contents.get(r.hash) ?? { users: new Set<string>(), first: r.at ?? '' };
    c.users.add(r.user);
    if ((r.at ?? '') < c.first) c.first = r.at ?? '';
    contents.set(r.hash, c);
  }
  return [...contents].sort(([, a], [, b]) => b.users.size - a.users.size || a.first.localeCompare(b.first))[0]?.[0];
}

/** The lines of the records from before games were sent: no level, shown at Normal in the original variant. */
function recordLines(d: LocalData, missionId: string): MissionLine[] {
  return Object.entries(d.oldRecords ?? {}).flatMap(([user, records]) => {
    const r = records[missionId];
    return r ? [{ player: profileOf(d, user), score: r.score, rank: r.rank, days: r.days, unitsLost: r.unitsLost, timeMs: r.timeMs, at: r.at, verified: false }] : [];
  });
}

/**
 * A mission's whole board, numbered. A verified line is on one content (hash) and the current computer
 * player; a not verified one shows whatever its own were (unknown or outdated).
 */
export function missionBoard(d: LocalData, missionId: string, level: AiLevel, { mapHash, fixBugs = false }: MissionBoardQuery): MissionLeaderboardEntry[] {
  const runs = Object.values(d.missionRuns ?? {}).filter((r) => r.missionId === missionId);
  const content = mapHash ?? commonContent(runs);
  const lines: MissionLine[] = !fixBugs && level === 'normal' ? recordLines(d, missionId) : [];
  for (const r of runs) {
    if (r.level !== level || !!r.fixBugs !== fixBugs) continue;
    if (r.status === 'verified' && (r.hash !== content || r.aiRevision !== AI_REVISION)) continue;
    const line = lineOf(d, r);
    if (!line) continue;
    const graded = r.status === 'verified' ? { score: r.score?.total, rank: r.score?.rank } : r.claim;
    lines.push({ ...line, score: graded?.score ?? null, rank: graded?.rank ?? null });
  }
  return ranked(lines, compareMissionResults).map((line, i) => ({ ...line, position: i + 1 }));
}
