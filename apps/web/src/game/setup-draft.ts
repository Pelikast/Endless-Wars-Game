/**
 * The game being prepared in the setup window of a mission: the map, the
 * base game, who plays each army and their COs, as rows of values that
 * ← → walk through. Pure: the screens only show it and send the steps.
 */
import { hasLuckLock, type GameId, type MapDef } from '@awm/engine';
import { AI_LEVELS, type AiLevel } from '@awm/ai';
import { computerArmies } from '@awm/online';
import { DEMO_MAPS } from '../maps/index.js';
import { rulesFor, type GameSetup } from './session.js';

/** CO keys a player can pick: every CO of every game ("aw2:andy", "awds:andy"...), base game first. */
export function coChoices(base: GameId): string[] {
  const { rules } = rulesFor(DEMO_MAPS.island, base);
  const order = (k: string) => (k.startsWith(`${base}:`) ? 0 : 1);
  return Object.keys(rules.cos).sort((a, b) => order(a) - order(b) || a.localeCompare(b));
}

export interface SetupDraft {
  mapId: string;
  map: MapDef;
  base: GameId;
  cos: (string | null)[];
  tagCos: (string | null)[];
  /** Who plays each army: true for the computer. */
  ai: boolean[];
  aiLevel: AiLevel[];
  /** The "fix the original game's bugs" variant (`GameSetup.fixBugs`): only offered where `canFixBugs`. */
  fixBugs: boolean;
  /** The mission's luck lock, on as its script has it (`GameSetup.luckLockOff` when off): only offered where `hasLuckLock`. */
  luckLock: boolean;
}

/**
 * One line of the setup window: one setting of one army, or the difficulty of the whole
 * mission (`difficulty`: the level of every computer army that plays; `player` is the first).
 * `fixBugs` and `luckLock` are settings of the whole game (`player` 0).
 */
export interface SetupRow {
  kind: 'who' | 'level' | 'co' | 'tag' | 'difficulty' | 'fixBugs' | 'luckLock';
  player: number;
}

/**
 * Whether the variant with the original game's bugs fixed can be asked for: the bugs are those of the
 * Advance Wars 1 and 2 computer player, so it needs one of those games' rules and a computer army.
 */
export const canFixBugs = (d: Pick<SetupDraft, 'base' | 'ai'>): boolean => hasBugVariant(d.base) && d.ai.some(Boolean);

/** Whether a game's rules have the fixed-bugs variant (its leaderboards are switched between the two). */
export const hasBugVariant = (base: GameId): boolean => base === 'aw1' || base === 'aw2';

/** One per army of `ARMIES`: each army's own commanding officer. */
const DEFAULT_COS = ['andy', 'olaf', 'eagle', 'kanbei', 'sturm'];

/** The COs the map gives, else the same CO in the base game, else a default per army. */
function withDefaultCos(d: SetupDraft): SetupDraft {
  const choices = coChoices(d.base);
  const cos = d.map.players.map((p, i) => {
    const co = p.co;
    const own = co && (choices.includes(co) ? co : choices.find((k) => k.endsWith(`:${co.split(':')[1]}`)));
    return own ?? choices.find((k) => k.endsWith(`:${DEFAULT_COS[i % DEFAULT_COS.length]}`)) ?? null;
  });
  // Tag partners are Dual Strike COs: kept whatever the base game, as the map gives them.
  const ds = coChoices('awds');
  const tagCos = d.map.players.map((p) => (p.tagCo && ds.includes(p.tagCo) ? p.tagCo : null));
  return { ...d, cos, tagCos };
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
}

/** A fresh draft for a map: the computer plays every army but the player's (`computerArmies`). */
export function draftFor(mapId: string, map: MapDef, { base = map.rules.base, humans, levels = [] }: DraftOptions = {}): SetupDraft {
  const aiLevel = map.players.map((_, i) => levels[i] ?? 'normal');
  const ai = computerArmies(map, humans);
  return withDefaultCos({ mapId, map, base, ai, aiLevel, cos: [], tagCos: [], fixBugs: false, luckLock: true });
}

/** The armies the computer plays. */
const playingComputers = (d: SetupDraft) => d.map.players.flatMap((_, i) => (d.ai[i] ? [i] : []));

/**
 * The rows of the setup window, in order: per army who, level, CO, and a tag partner
 * where the rules' game has tag battles (Dual Strike only).
 */
export function setupRows(d: SetupDraft): SetupRow[] {
  const rows: SetupRow[] = [];
  d.map.players.forEach((_, player) => {
    rows.push({ kind: 'who', player });
    if (d.ai[player]) rows.push({ kind: 'level', player });
    rows.push({ kind: 'co', player });
    if (d.base === 'awds') rows.push({ kind: 'tag', player });
  });
  if (hasLuckLock(d.map, d.base)) rows.push({ kind: 'luckLock', player: 0 });
  if (canFixBugs(d)) rows.push({ kind: 'fixBugs', player: 0 });
  return rows;
}

/** The one line of a mission's short setup: its difficulty, when a computer army plays. */
export function missionRows(d: SetupDraft): SetupRow[] {
  const first = playingComputers(d)[0];
  return first === undefined ? [] : [{ kind: 'difficulty', player: first }];
}

/** The values a row walks through ('' is "no CO" / "no partner"). */
export function rowChoices(d: SetupDraft, row: SetupRow): string[] {
  switch (row.kind) {
    case 'who':
      return ['human', 'computer'];
    case 'fixBugs':
      return ['original', 'fixed'];
    case 'luckLock':
      return ['off', 'on'];
    case 'level':
    case 'difficulty':
      return [...AI_LEVELS];
    case 'co':
      return ['', ...coChoices(d.base)];
    case 'tag':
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
      return d.cos[row.player] ?? '';
    case 'tag':
      return d.tagCos[row.player] ?? '';
    case 'fixBugs':
      return d.fixBugs ? 'fixed' : 'original';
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
      return { ...d, cos: at(d.cos, value || null) };
    case 'tag':
      return { ...d, tagCos: at(d.tagCos, value || null) };
    case 'fixBugs':
      return { ...d, fixBugs: value === 'fixed' };
    case 'luckLock':
      return { ...d, luckLock: value === 'on' };
  }
}

/** The draft with one row moved to its next (`dir` 1) or previous (-1) value, wrapping. */
export function stepRow(d: SetupDraft, row: SetupRow, dir: 1 | -1): SetupDraft {
  const values = rowChoices(d, row);
  const i = values.indexOf(rowValue(d, row));
  return setRow(d, row, values[(i + dir + values.length) % values.length] ?? '');
}

export const gameSetup = (d: SetupDraft, seed: number): GameSetup => ({
  mapId: d.mapId,
  map: d.map,
  base: d.base,
  cos: d.cos,
  tagCos: d.tagCos,
  ai: d.ai,
  aiLevel: d.aiLevel,
  seed,
  // Only when asked and offered: a setup without these options stays what it always was.
  ...(d.fixBugs && canFixBugs(d) ? { fixBugs: true } : {}),
  ...(!d.luckLock && hasLuckLock(d.map, d.base) ? { luckLockOff: true } : {}),
});
