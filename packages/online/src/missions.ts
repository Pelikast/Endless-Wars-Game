import { GAMES, isRankedGroup, normaliseBugFixes, type BugFixes, type GameId, type MapDef, type RankedGroup, type RankRule } from '@awm/engine';
import { AI_LEVELS, type AiLevel } from '@awm/ai';
import { canonicalJson } from './canonical.js';
import { defaultCos } from './cos.js';
import { rulesFor, type GameSetup } from './game.js';
import { blockingIssue, checkMapFile, isInt, isKnownCo, isObject, MAX_MAP_CHARS, type Checked } from './validate.js';

/**
 * The missions of the players' ROMs as ranked games (campaign, training, War
 * Room by the games' score; versus maps by days, losses and time): what of a mission the device sends to the server, how the server
 * checks and fingerprints it, and the one setup a leaderboard game is played
 * with. The server never keeps a mission's map (ROM data): it checks it,
 * replays the game on it and keeps only its hash.
 */

/** A ranked mission's id (`RomMission.id`): `aw1:130`, `aw2:147:hard`, `awds:237`. */
const MISSION_ID = /^(aw1|aw2|awds):\d{1,4}(:hard)?$/;
export const isMissionId = (v: unknown): v is string => typeof v === 'string' && MISSION_ID.test(v);

/** Highest `ROM_READER_VERSION` accepted (it is only recorded). */
export const MAX_READER = 1000;

/** The games rank their campaign, training and War Room missions by a score; a versus map has none. */
type MissionRanking = { group: RankedGroup; rank: RankRule } | { group: 'versus'; rank?: undefined };

/** What a ranked game on a mission needs of it: the parts of the `RomMission` that change the game or its score. */
export type MissionContent = MissionParts & MissionRanking;

interface MissionParts {
  id: string;
  game: GameId;
  /** Without the ROM's dialogues and name (`romFreeMap`): they change neither the game nor its score. */
  map: MapDef;
  /** Player slots whose CO the player picks. */
  coChoice: number[];
  /** Other slots the player commands (`RomMission.humans`). */
  humans?: number[];
  /** `ROM_READER_VERSION` of the reader that extracted it (recorded with the run, not part of the hash). */
  reader: number;
}

/** The mission fields `missionContentOf` reads (a `RomMission` has them all). */
export interface MissionSource {
  id: string;
  game: GameId;
  group: string;
  map: MapDef;
  rank?: RankRule;
  coChoice: number[];
  humans?: number[];
  playable: boolean;
  reader?: number;
}

/**
 * The computer levels a mission has a leaderboard at. The server replays every computer action: on the versus
 * maps one takes 9 to 14 ms on average at Easy and Normal (70 ms at most) whatever the map, and 0.2 to 5 s at
 * Hard, Extreme and Impossible, more than the 2 s of CPU an edge function gets. So their boards stop at Normal.
 */
export const boardLevels = (group: MissionContent['group']): readonly AiLevel[] => (group === 'versus' ? ['easy', 'normal'] : AI_LEVELS);

/** The map without the text a ROM gives it (dialogues, guidance, name), which the engine's rules never read. */
export function romFreeMap(map: MapDef): MapDef {
  const { dialogues: _dialogues, guide: _guide, ...rest } = map;
  return { ...rest, name: '' };
}

/** The map with the COs a game on it starts with written in (`defaultCos`), so that nothing of them is left to the device. */
function bakeCos(map: MapDef, game: GameId): MapDef {
  const cos = defaultCos(map, game);
  return { ...map, players: map.players.map((p, i) => ({ ...p, co: cos[i] ?? undefined })) };
}

/** The content of a mission that has a leaderboard (ranked or versus, playable, read by a known reader), else null. */
export function missionContentOf(m: MissionSource): MissionContent | null {
  if (!m.playable || !m.reader || !isMissionId(m.id)) return null;
  const { id, game, group, rank, coChoice, humans, reader } = m;
  const content = { id, game, map: romFreeMap(m.map), ...(humans?.length ? { humans } : {}), reader };
  // A versus map is ranked in its default settings only: its COs are part of it, none is left to pick.
  if (group === 'versus') return { ...content, group, map: bakeCos(content.map, game), coChoice: [] };
  return rank && isRankedGroup(group) ? { ...content, group, rank, coChoice } : null;
}

function checkRankRule(v: unknown): RankRule | null {
  if (!isObject(v) || !isInt(v.par, 1, 99)) return null;
  const flag = (k: 'fullPower' | 'fullTechnique') => (v[k] === undefined ? {} : typeof v[k] === 'boolean' ? { [k]: v[k] } : null);
  const power = flag('fullPower');
  const technique = flag('fullTechnique');
  return power && technique ? { par: v.par, ...power, ...technique } : null;
}

/** The group of a sent mission with its rank rule: one for the groups the games rank, none for a versus map. */
function checkRanking(group: unknown, rank: unknown): Checked<MissionRanking> {
  if (group === 'versus') return rank === undefined ? { ok: true, value: { group } } : { ok: false, reason: 'rank' };
  if (!isRankedGroup(group)) return { ok: false, reason: 'group' };
  const rule = checkRankRule(rank);
  return rule ? { ok: true, value: { group, rank: rule } } : { ok: false, reason: 'rank' };
}

/** Distinct player slots of a map of `players` armies. */
function checkSlots(v: unknown, players: number): number[] | null {
  if (!Array.isArray(v) || v.length > players || !v.every((s) => isInt(s, 0, players - 1)) || new Set(v).size !== v.length) return null;
  return v as number[];
}

/**
 * A mission as a device sent it for the run `id`: every field checked, the map read by the engine
 * (`parseMapFile`, which rebuilds it field by field) with the mission's exact rules and no blocking issue.
 */
export function checkMissionContent(raw: unknown, id: string): Checked<MissionContent> {
  const bad = (reason: string, detail?: string): Checked<MissionContent> => ({ ok: false, reason, ...(detail ? { detail } : {}) });
  if (!isObject(raw)) return bad('mission');
  if (raw.id !== id || !isMissionId(id)) return bad('id');
  const game = GAMES.find((g) => g === raw.game);
  if (!game || id.split(':')[0] !== game) return bad('game');
  const ranking = checkRanking(raw.group, raw.rank);
  if (!ranking.ok) return bad(ranking.reason);
  if (!isInt(raw.reader, 1, MAX_READER)) return bad('reader');
  const text = isObject(raw.map) ? JSON.stringify(raw.map) : '';
  if (!text || text.length > MAX_MAP_CHARS) return bad('map');
  const read = checkMapFile(text, 'map');
  if (!read.ok) return bad(read.reason);
  const map = romFreeMap(read.value);
  if (map.rules.base !== game || map.rules.custom) return bad('rules');
  const blocking = blockingIssue(map, game);
  if (blocking) return bad(`issue.${blocking.code}`, blocking.detail);
  const coChoice = checkSlots(raw.coChoice, map.players.length);
  const humans = raw.humans === undefined ? [] : checkSlots(raw.humans, map.players.length);
  if (!coChoice || !humans || (ranking.value.group === 'versus' && coChoice.length)) return bad('slots');
  return { ok: true, value: { id, game, ...ranking.value, map, coChoice, ...(humans.length ? { humans } : {}), reader: raw.reader } };
}

/** SHA-256 of a text (UTF-8), in lowercase hexadecimal (Web Crypto: browsers, Deno and Node have it). */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The fingerprint of what a mission plays (map, rank rule, who chooses and commands which army): two
 * dumps of the same ROM give the same hash, a different dump or a modified one another.
 */
export function missionHash(c: MissionContent): Promise<string> {
  return sha256Hex(canonicalJson({ group: c.group, rank: c.rank, map: c.map, coChoice: c.coChoice, humans: c.humans ?? [] }));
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
 * campaigns). The enemy army that AW1's first three Field Training missions
 * hand to the player's controller stays the computer's: Nell's lines there
 * expect an enemy that fights back ("You can't let mech units frighten you").
 */
export function computerArmies(map: Pick<MapDef, 'players'>, humans: readonly number[] = []): boolean[] {
  return map.players.map((_, k) => k > 0 && !(humans.includes(k) && playerAlly(map, k)));
}

/**
 * The setup of a leaderboard game on a mission: the armies as the original mission gives them, every
 * computer army at `level` with the mission's CO and partner, the player's own CO only where the game lets
 * them pick it (`coChoice`; a Dual Strike partner too), the seed from the server.
 */
export function missionSetup(
  c: Pick<MissionContent, 'id' | 'game' | 'map' | 'coChoice' | 'humans'>,
  seed: number,
  level: AiLevel,
  aiRevision: number,
  cos: readonly (string | null)[],
  tagCos?: readonly (string | null)[],
  fixBugs?: BugFixes,
): GameSetup {
  const fixes = normaliseBugFixes(fixBugs, c.game);
  const { map } = c;
  const ai = computerArmies(map, c.humans);
  const chosen = (i: number) => c.coChoice.includes(i) && !ai[i];
  return {
    mapId: c.id,
    map,
    base: c.game,
    cos: map.players.map((p, i) => (chosen(i) ? cos[i] ?? null : p.co ?? null)),
    tagCos: map.players.map((p, i) => (chosen(i) && c.game === 'awds' ? tagCos?.[i] ?? null : p.tagCo ?? null)),
    ai,
    aiLevel: map.players.map(() => level),
    seed,
    aiRevision,
    ...(fixes ? { fixBugs: fixes } : {}),
  };
}

/** The player's chosen COs of a mission setup: a CO of the mission's own game, and a Dual Strike partner or none. */
export function checkMissionCos(c: Pick<MissionContent, 'game' | 'map' | 'coChoice'>, setup: Pick<GameSetup, 'cos' | 'tagCos' | 'ai'>): boolean {
  const known = rulesFor(c.map, c.game).rules.cos;
  return c.coChoice.every((i) => {
    if (setup.ai?.[i]) return true;
    const co = setup.cos[i];
    const tag = setup.tagCos?.[i] ?? null;
    return isKnownCo(known, co) && co.startsWith(`${c.game}:`) && (tag === null || (isKnownCo(known, tag) && tag.startsWith('awds:')));
  });
}

/**
 * The level a game set up on the device counts for on the mission's leaderboard: the one of its computer
 * armies when the setup is the mission's own (`missionSetup`) and the mission has a board at that level
 * (`boardLevels`), else null (changed armies, levels or COs, changed match rules, or the mission's luck lock
 * switched off).
 */
export function missionRunLevel(setup: GameSetup, c: MissionContent): AiLevel | null {
  const n = c.map.players.length;
  const std = missionSetup(c, setup.seed, 'normal', 0, setup.cos, setup.tagCos);
  const active = std.ai?.flatMap((ai, i) => (ai ? [i] : [])) ?? [];
  const level = setup.aiLevel?.[active[0] ?? -1] ?? 'normal';
  const list = <T>(v: readonly T[] | undefined, fill: T) => Array.from({ length: n }, (_, i) => v?.[i] ?? fill);
  const same = <T>(a: readonly T[] | undefined, b: readonly T[] | undefined, fill: T) => JSON.stringify(list(a, fill)) === JSON.stringify(list(b, fill));
  const standard =
    !setup.luckLockOff &&
    !setup.customRules &&
    setup.mapId === c.id &&
    setup.base === c.game &&
    setup.map.players.length === n &&
    same(setup.ai, std.ai, false) &&
    same(setup.cos, std.cos, null) &&
    same(setup.tagCos, std.tagCos, null) &&
    active.every((i) => (setup.aiLevel?.[i] ?? 'normal') === level);
  return standard && boardLevels(c.group).includes(level) && checkMissionCos(c, setup) ? level : null;
}
