/**
 * The game being prepared in the setup window of a mission: the map, the
 * base game, who plays each army and their COs, as rows of values that
 * ← → walk through. Pure: the screens only show it and send the steps.
 */
import type { GameId, MapDef } from '@awm/engine';
import { AI_LEVELS, type AiLevel } from '@awm/ai';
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
  /** Computer armies that only end their turns (`passiveArmies`): no level, never a human. */
  passive: boolean[];
  aiLevel: AiLevel[];
}

/** One line of the setup window: one setting of one army. */
export interface SetupRow {
  kind: 'who' | 'level' | 'co' | 'tag';
  player: number;
}

const DEFAULT_COS = ['andy', 'olaf', 'eagle', 'kanbei'];

/** The COs the map gives, else the same CO in the base game, else a default per army. */
function withDefaultCos(d: SetupDraft): SetupDraft {
  const choices = coChoices(d.base);
  const cos = d.map.players.map((p, i) => {
    const co = p.co;
    const own = co && (choices.includes(co) ? co : choices.find((k) => k.endsWith(`:${co.split(':')[1]}`)));
    return own ?? choices.find((k) => k.endsWith(`:${DEFAULT_COS[i % 4]}`)) ?? null;
  });
  // Tag partners are Dual Strike COs: kept whatever the base game, as the map gives them.
  const ds = coChoices('awds');
  const tagCos = d.map.players.map((p) => (p.tagCo && ds.includes(p.tagCo) ? p.tagCo : null));
  return { ...d, cos, tagCos };
}

/** Is army `k` on the first army's team (the player's)? */
function playerAlly(map: Pick<MapDef, 'players'>, k: number): boolean {
  return (map.players[k]?.team ?? k) === (map.players[0]?.team ?? 0);
}

/**
 * Who the computer plays when a map is picked: every army but the first,
 * whatever the map file says (the player switches them in the setup window
 * for a game between friends), except the allies the player commands in the
 * original mission (`RomMission.humans`: The Final Battle!, the AW2 and DS
 * campaigns).
 */
export function computerArmies(map: Pick<MapDef, 'players'>, humans: readonly number[] = []): boolean[] {
  return map.players.map((_, k) => k > 0 && !(humans.includes(k) && playerAlly(map, k)));
}

/**
 * The enemy armies the original mission hands to the player (AW1's first
 * Field Training missions set Blue Moon's controller to the player's): the
 * player never moves them there, so the computer only ends their turns.
 */
function passiveArmies(map: Pick<MapDef, 'players'>, humans: readonly number[] = []): boolean[] {
  return map.players.map((_, k) => humans.includes(k) && !playerAlly(map, k));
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

/** A fresh draft for a map: the computer plays every army but the player's (`computerArmies`, `passiveArmies`). */
export function draftFor(mapId: string, map: MapDef, { base = map.rules.base, humans, levels = [] }: DraftOptions = {}): SetupDraft {
  const aiLevel = map.players.map((_, i) => levels[i] ?? 'normal');
  const passive = passiveArmies(map, humans);
  const ai = computerArmies(map, humans);
  return withDefaultCos({ mapId, map, base, ai, passive, aiLevel, cos: [], tagCos: [] });
}

/** The rows of the setup window, in order: per army who, level, CO, partner. */
export function setupRows(d: SetupDraft): SetupRow[] {
  const rows: SetupRow[] = [];
  d.map.players.forEach((_, player) => {
    rows.push({ kind: 'who', player });
    if (d.ai[player] && !d.passive[player]) rows.push({ kind: 'level', player });
    rows.push({ kind: 'co', player }, { kind: 'tag', player });
  });
  return rows;
}

/** The values a row walks through ('' is "no CO" / "no partner"). */
export function rowChoices(d: SetupDraft, row: SetupRow): string[] {
  switch (row.kind) {
    case 'who':
      return d.passive[row.player] ? ['computer'] : ['human', 'computer'];
    case 'level':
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
      return d.aiLevel[row.player] ?? 'normal';
    case 'co':
      return d.cos[row.player] ?? '';
    case 'tag':
      return d.tagCos[row.player] ?? '';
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
    case 'co':
      return { ...d, cos: at(d.cos, value || null) };
    case 'tag':
      return { ...d, tagCos: at(d.tagCos, value || null) };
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
  ...(d.passive.some(Boolean) ? { passive: d.passive } : {}),
  seed,
});
