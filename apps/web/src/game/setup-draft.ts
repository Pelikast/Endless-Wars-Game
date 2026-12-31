/**
 * The game being prepared in the setup window of a mission: the map, the
 * base game, who plays each army and their COs, as rows of values that
 * ← → walk through. Pure: the screens only show it and send the steps.
 * The window's first page holds what stays ranked (difficulty, the player's own CO), its custom page every
 * army and, on the free and War Room maps, the match rules (`match-rules.ts`). The switches of the original
 * games' bugs are chosen here too (the maps' pages use them as well).
 */
import {
  bugFixesOf,
  bugFixGroupsOf,
  bugFixGroupState,
  enabledBugFixes,
  hasLuckLock,
  normaliseBugFixes,
  toggleBugFixGroup,
  type BugFixes,
  type BugFixGroup,
  type BugFixId,
  type GameId,
  type MapDef,
} from '@awm/engine';
import { AI_LEVELS, type AiLevel } from '@awm/ai';
import { coChoices, computerArmies, defaultCos } from '@awm/online';
import type { RomMission } from '@awm/rom';
import { MATCH_RULES, matchRuleChoices, matchRulesOf, pickMatchRule, withMatchRules, type MatchRule, type MatchRules } from './match-rules.js';
import type { GameSetup } from './session.js';

export { coChoices };

export interface SetupDraft {
  mapId: string;
  map: MapDef;
  base: GameId;
  cos: (string | null)[];
  tagCos: (string | null)[];
  /** Who plays each army: true for the computer. */
  ai: boolean[];
  aiLevel: AiLevel[];
  /** The original games' bugs to fix (`GameSetup.fixBugs`), none for the original: only offered where `canFixBugs`. */
  fixBugs: readonly BugFixId[];
  /** The mission's luck lock, on as its script has it (`GameSetup.luckLockOff` when off): only offered where `hasLuckLock`. */
  luckLock: boolean;
  /**
   * The match rules as chosen (`GameSetup.customRules` when they are not the map's own): only on the maps
   * that offer them, War Room, versus and Design Room.
   */
  rules?: MatchRules;
}

/**
 * One line of the setup window: one setting of one army, or the difficulty of the whole
 * mission (`difficulty`: the level of every computer army that plays; `player` is the first).
 * `myCo` / `myTag`: the CO and partner a player picks freely, on the first page (the same value as the
 * army's `co` / `tag` line, but walking only what counts for the leaderboard). `custom`, `rule`, `fixBugs`,
 * `bugFix` and `luckLock` are settings of the whole game (`player` 0): `custom` and `fixBugs` only lead to a
 * page, the second one holding one `bugFix` switch per group of bugs.
 */
export type SetupRow =
  | { kind: 'who' | 'level' | 'co' | 'tag' | 'myCo' | 'myTag' | 'difficulty' | 'custom' | 'fixBugs' | 'luckLock'; player: number }
  | { kind: 'rule'; player: 0; rule: MatchRule }
  | { kind: 'bugFix'; player: 0; group: BugFixGroup };

/**
 * Whether fixes of the original game's bugs can be asked for: the bugs are those of the Advance Wars 1
 * and 2 computer player, so it needs one of those games' rules and a computer army.
 */
export const canFixBugs = (d: Pick<SetupDraft, 'base' | 'ai'>): boolean => hasBugVariant(d.base) && d.ai.some(Boolean);

/** Whether a game's rules have bugs to fix, and so a "bugs fixed" leaderboard beside the original's. */
export const hasBugVariant = (base: GameId): boolean => bugFixesOf(base).length > 0;

/** The groups of `base`'s rules with a fix on, a partly fixed one included: what the lines about them count and name. */
export const fixedBugGroups = (fixBugs: BugFixes | undefined, base: GameId): BugFixGroup[] => bugFixGroupsOf(base).filter((group) => bugFixGroupState(fixBugs, group, base) !== 'off');

/**
 * The choice to remember once a game of `base` has started with `used`: its fixes as played, and those
 * `wanted` for the bugs this game's rules do not have, which it could not say anything about.
 */
export function rememberedBugFixes(wanted: BugFixes | undefined, used: BugFixes | undefined, base: GameId): BugFixId[] {
  const own = bugFixesOf(base);
  const others = Array.isArray(wanted) ? wanted.filter((id: BugFixId) => !own.includes(id)) : [];
  return [...enabledBugFixes(used, base), ...others];
}

/** The draft's COs as its map gives them (`defaultCos`, `startCos` in their place), and the map's tag partners. */
function withDefaultCos(d: SetupDraft, startCos: RomMission['startCos']): SetupDraft {
  // Tag partners are Dual Strike COs: kept whatever the base game, as the map gives them.
  const ds = coChoices('awds');
  const tagCos = d.map.players.map((p) => (p.tagCo && ds.includes(p.tagCo) ? p.tagCo : null));
  const players = d.map.players.map((p, i) => ({ ...p, co: startCos?.[i] ?? p.co }));
  return { ...d, cos: defaultCos({ players }, d.base), tagCos };
}

/** Who the computer plays as the map itself says (the editor's test games), every army but the first where it says nothing. */
export function mapArmies(map: Pick<MapDef, 'players'>): boolean[] {
  return map.players.map((p, k) => p.ai ?? k > 0);
}

interface DraftOptions {
  /** The rules' base game (the mission's game); the map's by default. */
  base?: GameId;
  /** The other armies the player commands (`computerArmies`). */
  humans?: readonly number[];
  /** Difficulty per army; Normal by default. */
  levels?: readonly AiLevel[];
  /** The COs to start with where the map's are not them (`RomMission.startCos`). */
  startCos?: RomMission['startCos'];
}

/** A fresh draft for a map: the computer plays every army but the player's (`computerArmies`). */
export function draftFor(mapId: string, map: MapDef, { base = map.rules.base, humans, levels = [], startCos }: DraftOptions = {}): SetupDraft {
  const aiLevel = map.players.map((_, i) => levels[i] ?? 'normal');
  const ai = computerArmies(map, humans);
  return withDefaultCos({ mapId, map, base, ai, aiLevel, cos: [], tagCos: [], fixBugs: [], luckLock: true }, startCos);
}

/** A fresh draft for a mission of the player's ROM, as the original sets it up. */
export function missionDraft(m: RomMission, levels?: readonly AiLevel[]): SetupDraft {
  const draft = draftFor(m.id, m.map, { base: m.game, humans: m.humans, startCos: m.startCos, levels });
  // The cartridges let the match rules be changed on their free maps only; the War Room takes them here too.
  return m.group === 'versus' || m.group === 'design' || m.group === 'warRoom' ? { ...draft, rules: matchRulesOf(m.map) } : draft;
}

/** The armies the computer plays. */
const playingComputers = (d: SetupDraft) => d.map.players.flatMap((_, i) => (d.ai[i] ? [i] : []));

/**
 * The rows of the custom page, in order: per army who, level, CO, and a tag partner where the rules' game has
 * tag battles (Dual Strike only); then the match rules where the map takes them, and the luck lock.
 */
export function setupRows(d: SetupDraft): SetupRow[] {
  const rows: SetupRow[] = [];
  d.map.players.forEach((_, player) => {
    rows.push({ kind: 'who', player });
    if (d.ai[player]) rows.push({ kind: 'level', player });
    rows.push({ kind: 'co', player });
    if (d.base === 'awds') rows.push({ kind: 'tag', player });
  });
  if (d.rules) rows.push(...matchRuleRows());
  if (hasLuckLock(d.map, d.base)) rows.push({ kind: 'luckLock', player: 0 });
  return rows;
}

/** One line per match rule. */
const matchRuleRows = (): SetupRow[] => MATCH_RULES.map((rule) => ({ kind: 'rule', player: 0, rule }));

/** The submenu's lines: one switch per group of bugs of the rules' game. */
export const bugFixRows = (d: Pick<SetupDraft, 'base'>): SetupRow[] => bugFixGroupsOf(d.base).map((group) => ({ kind: 'bugFix', player: 0, group }));

/**
 * The rows of the first page: the difficulty when a computer army plays, the CO (and in Dual Strike the
 * partner) of each army a person commands among those whose CO the leaderboard leaves free (`free`,
 * `MissionContent.coChoice`), the bugs and the way to the custom page.
 */
export function missionRows(d: SetupDraft, free: readonly number[]): SetupRow[] {
  const first = playingComputers(d)[0];
  const rows: SetupRow[] = first === undefined ? [] : [{ kind: 'difficulty', player: first }];
  for (const player of free.filter((i) => !d.ai[i])) {
    rows.push({ kind: 'myCo', player });
    if (d.base === 'awds') rows.push({ kind: 'myTag', player });
  }
  if (canFixBugs(d)) rows.push({ kind: 'fixBugs', player: 0 });
  rows.push({ kind: 'custom', player: 0 });
  return rows;
}

/** The values a row walks through ('' is "no CO" / "no partner"); none for a line that only leads on. */
export function rowChoices(d: SetupDraft, row: SetupRow): string[] {
  switch (row.kind) {
    case 'who':
      return ['human', 'computer'];
    case 'custom':
    case 'fixBugs':
      return [];
    case 'rule':
      return d.rules ? matchRuleChoices(d.map, d.base, row.rule).map(String) : [];
    case 'bugFix':
    case 'luckLock':
      return ['off', 'on'];
    case 'level':
    case 'difficulty':
      return [...AI_LEVELS];
    case 'co':
      return ['', ...coChoices(d.base)];
    // A leaderboard takes the player's CO among the mission's own game's (`missionRunLevel`), never none.
    case 'myCo':
      return coChoices(d.base).filter((k) => k.startsWith(`${d.base}:`));
    case 'tag':
    case 'myTag':
      return ['', ...coChoices('awds').filter((k) => k.startsWith('awds:'))];
  }
}

export function rowValue(d: SetupDraft, row: SetupRow): string {
  switch (row.kind) {
    case 'who':
      return d.ai[row.player] ? 'computer' : 'human';
    case 'level':
    case 'difficulty':
      return d.aiLevel[row.player] ?? 'normal';
    case 'co':
    case 'myCo':
      return d.cos[row.player] ?? '';
    case 'tag':
    case 'myTag':
      return d.tagCos[row.player] ?? '';
    case 'custom':
      return '';
    case 'rule':
      return String(d.rules?.[row.rule]);
    case 'fixBugs':
      // How many groups are on, among those of the rules' game.
      return String(fixedBugGroups(d.fixBugs, d.base).length);
    case 'bugFix':
      return bugFixGroupState(d.fixBugs, row.group, d.base);
    case 'luckLock':
      return d.luckLock ? 'on' : 'off';
  }
}

/** The draft with one row set to `value`. */
function setRow(d: SetupDraft, row: SetupRow, value: string): SetupDraft {
  const at = <T>(list: T[], v: T) => list.map((x, i) => (i === row.player ? v : x));
  switch (row.kind) {
    case 'who':
      return { ...d, ai: at(d.ai, value === 'computer') };
    case 'level':
      return { ...d, aiLevel: at(d.aiLevel, value as AiLevel) };
    case 'difficulty': {
      const playing = playingComputers(d);
      return { ...d, aiLevel: d.aiLevel.map((l, i) => (playing.includes(i) ? (value as AiLevel) : l)) };
    }
    case 'co':
    case 'myCo':
      return { ...d, cos: at(d.cos, value || null) };
    case 'tag':
    case 'myTag':
      return { ...d, tagCos: at(d.tagCos, value || null) };
    case 'custom':
    case 'fixBugs':
      return d;
    case 'rule':
      return d.rules ? { ...d, rules: pickMatchRule(d.rules, d.map, d.base, row.rule, value) } : d;
    case 'bugFix':
      // A switch turns over whatever the value: a partly fixed group (never a value to choose) turns on whole.
      return { ...d, fixBugs: toggleBugFixGroup(d.fixBugs, row.group, d.base) };
    case 'luckLock':
      return { ...d, luckLock: value === 'on' };
  }
}

/** The draft with one row moved to its next (`dir` 1) or previous (-1) value, wrapping. */
export function stepRow(d: SetupDraft, row: SetupRow, dir: 1 | -1): SetupDraft {
  const values = rowChoices(d, row);
  if (!values.length) return d;
  const i = values.indexOf(rowValue(d, row));
  // A value the line does not offer (a CO the custom page took from another game): either way enters the list.
  const next = i < 0 ? (dir > 0 ? 0 : values.length - 1) : (i + dir + values.length) % values.length;
  return setRow(d, row, values[next] ?? '');
}

export function gameSetup(d: SetupDraft, seed: number): GameSetup {
  const fixBugs = canFixBugs(d) ? normaliseBugFixes(d.fixBugs, d.base) : undefined;
  const map = d.rules ? withMatchRules(d.map, d.rules) : d.map;
  return {
    mapId: d.mapId,
    map,
    base: d.base,
    cos: d.cos,
    tagCos: d.tagCos,
    ai: d.ai,
    aiLevel: d.aiLevel,
    seed,
    // Only when asked and offered: a setup without these options stays what it always was.
    ...(fixBugs ? { fixBugs } : {}),
    ...(!d.luckLock && hasLuckLock(d.map, d.base) ? { luckLockOff: true } : {}),
    ...(map !== d.map ? { customRules: true } : {}),
  };
}
