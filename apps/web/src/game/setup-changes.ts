/**
 * What a prepared game changes from its mission: the changes that take it off the mission's leaderboard, and
 * what the custom page's "Reset all" puts back. `missionRunLevel` alone decides whether a game counts; these
 * only name why, line by line, for the setup window.
 */
import { hasLuckLock } from '@awm/engine';
import { boardLevels, missionSetup, type MissionContent } from '@awm/online';
import { MATCH_RULES, matchRulesChanged, matchRulesOf, type MatchRule } from './match-rules.js';
import type { SetupDraft, SetupRow } from './setup-draft.js';

/**
 * One reason a game would not count. `co` / `tag`: an imposed CO or partner changed; `freeCo`: the player's
 * own CO is none or another game's; `levels`: computers at different levels; `boardLevel`: a level the
 * mission has no leaderboard at.
 */
export type UnrankedChange =
  | { kind: 'who' | 'co' | 'tag' | 'freeCo'; player: number }
  | { kind: 'levels' | 'boardLevel' | 'luckLock' }
  | { kind: 'rule'; rule: MatchRule };

/** A CO the leaderboard takes where the player picks their own (`checkMissionCos`). */
const ranksAsOwn = (d: Pick<SetupDraft, 'base'>, co: string | null | undefined): boolean => !!co && co.startsWith(`${d.base}:`);

/** The levels of the computer armies that play, in the armies' order. */
const playingLevels = (d: SetupDraft) => d.aiLevel.filter((_, i) => d.ai[i]);

function armyChanges(d: SetupDraft, content: MissionContent): UnrankedChange[] {
  const std = missionSetup(content, 0, 'normal', 0, d.cos, d.tagCos);
  return d.map.players.flatMap((_, player) => {
    const out: UnrankedChange[] = [];
    if (d.ai[player] !== std.ai?.[player]) out.push({ kind: 'who', player });
    if (content.coChoice.includes(player) && !std.ai?.[player]) {
      if (!d.ai[player] && !ranksAsOwn(d, d.cos[player])) out.push({ kind: 'freeCo', player });
    } else {
      if ((d.cos[player] ?? null) !== (std.cos[player] ?? null)) out.push({ kind: 'co', player });
      if ((d.tagCos[player] ?? null) !== (std.tagCos?.[player] ?? null)) out.push({ kind: 'tag', player });
    }
    return out;
  });
}

/** Why `d` would not count for the leaderboard of `content`, one change each; none when nothing stands in the way. */
export function unrankedChanges(d: SetupDraft, content: MissionContent): UnrankedChange[] {
  const changes = armyChanges(d, content);
  const levels = playingLevels(d);
  const level = levels[0] ?? 'normal';
  if (levels.some((l) => l !== level)) changes.push({ kind: 'levels' });
  else if (!boardLevels(content.group).includes(level)) changes.push({ kind: 'boardLevel' });
  const own = d.rules && matchRulesOf(d.map);
  for (const rule of MATCH_RULES) if (d.rules && own && d.rules[rule] !== own[rule]) changes.push({ kind: 'rule', rule });
  if (!d.luckLock && hasLuckLock(d.map, d.base)) changes.push({ kind: 'luckLock' });
  return changes;
}

/** Whether a line of the window holds one of the `changes`. */
export function unrankingRow(d: SetupDraft, row: SetupRow, changes: readonly UnrankedChange[]): boolean {
  return changes.some((c) => {
    switch (c.kind) {
      case 'who':
        return row.kind === 'who' && row.player === c.player;
      case 'co':
      case 'freeCo':
        return (row.kind === 'co' || row.kind === 'myCo') && row.player === c.player;
      case 'tag':
        return (row.kind === 'tag' || row.kind === 'myTag') && row.player === c.player;
      case 'levels':
        return row.kind === 'level' && d.aiLevel[row.player] !== playingLevels(d)[0];
      case 'boardLevel':
        return row.kind === 'level' || row.kind === 'difficulty';
      case 'luckLock':
        return row.kind === 'luckLock';
      case 'rule':
        return row.kind === 'rule' && row.rule === c.rule;
    }
  });
}

/** The difficulty the first page shows: the level of the first computer of the mission that still is one. */
function difficulty(d: SetupDraft, original: SetupDraft) {
  const first = original.ai.findIndex((ai, i) => ai && d.ai[i]);
  return d.aiLevel[first >= 0 ? first : original.ai.indexOf(true)] ?? 'normal';
}

/**
 * The mission as `original` sets it up, keeping what the first page chose: the difficulty (for every computer),
 * the bug fixes, and in the `free` slots the player's own CO and partner. A CO no leaderboard takes there was
 * picked on the custom page: the mission's comes back.
 */
export function resetDraft(d: SetupDraft, original: SetupDraft, free: readonly number[]): SetupDraft {
  const level = difficulty(d, original);
  const mine = (i: number) => free.includes(i) && !original.ai[i];
  return {
    ...original,
    fixBugs: d.fixBugs,
    aiLevel: original.aiLevel.map((own, i) => (original.ai[i] ? level : own)),
    cos: original.cos.map((co, i) => (mine(i) && ranksAsOwn(d, d.cos[i]) ? (d.cos[i] ?? null) : co)),
    tagCos: original.tagCos.map((co, i) => (mine(i) ? (d.tagCos[i] ?? null) : co)),
  };
}

/** Whether the custom page holds anything "Reset all" would undo. */
export function customised(d: SetupDraft, original: SetupDraft, free: readonly number[]): boolean {
  const own = resetDraft(d, original, free);
  return d.map.players.some((_, i) => d.ai[i] !== own.ai[i] || d.cos[i] !== own.cos[i] || d.tagCos[i] !== own.tagCos[i] || (d.ai[i] && d.aiLevel[i] !== own.aiLevel[i])) || d.luckLock !== own.luckLock || (!!d.rules && matchRulesChanged(d.map, d.rules));
}
