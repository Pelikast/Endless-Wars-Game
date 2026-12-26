/**
 * What a `LocalService` does with the challenges of the day, as the server's rules and functions do
 * (migration 20261227120000): none shows before its opening, each day has one, and it is played in the
 * original variant.
 */
import { AI_LEVELS } from '@awm/ai';
import type { BugFixes, MapDef } from '@awm/engine';
import { challengeIsOpen, checkChallenge, isDay } from './daily.js';
import type { LocalData, StoredMap } from './local-data.js';
import { OnlineError, validOrThrow } from './service.js';
import type { ChallengeQuery, ChallengeSummary, MapSummary } from './types.js';
import { cleanMeta } from './validate.js';

/** Most challenges one page lists, and how many when the caller does not say (`daily_challenges`). */
const MAX_PAGE = 60;
const DEFAULT_PAGE = 30;

/** False for a challenge not open yet. */
export const isShown = (m: StoredMap, now: Date): boolean => !m.dailyOn || challengeIsOpen(m.dailyOn, now);

/** A challenge as it is stored: no owner, one per day. */
export function newChallenge(maps: LocalData['maps'], id: string, day: string, map: MapDef, at: string): StoredMap {
  if (!isDay(day)) throw new OnlineError('invalid', 'challenge.day');
  const checked = validOrThrow(checkChallenge(map));
  if (Object.values(maps).some((m) => m.dailyOn === day)) throw new OnlineError('invalid', 'duplicate');
  return { id, owner: null, meta: cleanMeta(undefined), map: checked, version: 1, createdAt: at, updatedAt: at, dailyOn: day };
}

/** A challenge is ranked in the original variant only. */
export function checkChallengeStart(m: StoredMap, fixBugs: BugFixes | undefined): void {
  if (m.dailyOn && fixBugs) throw new OnlineError('invalid', 'challengeVariant');
}

/** The levels `user` has a verified win at, easiest first. */
function wonLevels(d: LocalData, m: StoredMap, user: string | undefined) {
  const won = Object.values(d.runs).filter((r) => r.mapId === m.id && r.version === m.version && r.user === user && r.status === 'verified' && r.score?.won);
  return AI_LEVELS.filter((level) => won.some((r) => r.level === level));
}

/** A page of the open challenges, newest first. */
export function listChallenges(d: LocalData, user: string | undefined, now: Date, summary: (m: StoredMap) => MapSummary, q: ChallengeQuery): ChallengeSummary[] {
  const offset = Math.max(q.offset ?? 0, 0);
  const limit = Math.min(Math.max(q.limit ?? DEFAULT_PAGE, 1), MAX_PAGE);
  return Object.values(d.maps)
    .flatMap((m) => (m.dailyOn && isShown(m, now) ? [{ m, day: m.dailyOn }] : []))
    .sort((a, b) => b.day.localeCompare(a.day))
    .slice(offset, offset + limit)
    .map(({ m, day }) => ({ ...summary(m), dailyOn: day, wonLevels: wonLevels(d, m, user) }));
}
