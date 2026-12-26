/**
 * "Next mission" on the result screen of a won mission: the following
 * mission of the same series of the player's ROM (same game, series and
 * difficulty switch, in the campaign screen's order), set up as the campaign
 * screen would, at the difficulty the player just won at. Pure.
 */
import type { AiLevel } from '@awm/ai';
import { enabledBugFixes } from '@awm/engine';
import type { RomMission } from '@awm/rom';
import { missionsOf } from './campaign-list.js';
import type { GameSetup } from './session.js';
import { gameSetup, missionDraft } from './setup-draft.js';

/** The difficulty a game was played at: the level of its first computer army that plays (`difficulty` row). */
export function playedLevel(setup: GameSetup): AiLevel {
  const first = (setup.ai ?? []).findIndex((ai) => ai);
  return (first >= 0 && setup.aiLevel?.[first]) || 'normal';
}

/** The next playable mission after `mapId` in its series; null after the last one, or for a map that is no mission. */
export function nextMission(missions: RomMission[], mapId: string): RomMission | null {
  const played = missions.find((m) => m.id === mapId);
  if (!played) return null;
  const series = missionsOf(missions, played.game, played.group, played.hard);
  return series.slice(series.indexOf(played) + 1).find((m) => m.playable) ?? null;
}

/** The game "Next mission" starts after `played`, with a new seed; null when there is none. */
export function nextMissionSetup(missions: RomMission[], played: GameSetup, seed: number): GameSetup | null {
  const next = nextMission(missions, played.mapId);
  if (!next) return null;
  const level = playedLevel(played);
  const draft = missionDraft(next, next.map.players.map(() => level));
  // The game's options carry over (dropped by `gameSetup` where the next mission does not offer them).
  return gameSetup({ ...draft, fixBugs: enabledBugFixes(played.fixBugs, next.game), luckLock: !played.luckLockOff }, seed);
}
