import { AI_LEVELS, AI_REVISION } from '@awm/ai';
import { GAMES, readBugFixes, withoutRomDialogues, type Action, type MapDef } from '@awm/engine';
import { MAX_ACTIONS, type Checked, type RunTicket, type SaveSlot, isDay } from '@awm/online';
import { Session, type GameSetup } from '../game/session.js';
import type { RankedGame } from '../online/client.js';
import { parseRecords, type Records } from '../records.js';
import { isSceneList, type SavedGame } from '../settings.js';

/**
 * A player's progress as it leaves the device (cloud slots, save files): the
 * game in progress and the mission records. Whatever comes back is untrusted:
 * every field is checked and a saved game must replay with the engine before
 * anything is written on the device.
 */

/** Version of the slots' payloads (`CloudSave.format`) and of save files. */
export const PROGRESS_FORMAT = 1;

/** Most mission records kept (the three games have a few hundred missions). */
const MAX_RECORDS = 5000;
const MAX_ID = 120;

type Fields = Record<string, unknown>;
/** A plain JSON object (not null, not a list): what every stored record is read from. */
export const isObject = (v: unknown): v is Fields => !!v && typeof v === 'object' && !Array.isArray(v);
const isText = (v: unknown, max = MAX_ID): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const isInteger = (v: unknown): v is number => Number.isSafeInteger(v);
const isCount = (v: unknown, max = Number.MAX_SAFE_INTEGER): v is number => isInteger(v) && v >= 0 && v <= max;
/** An AI revision when given (undefined when absent, null when out of range). */
const revisionOf = (v: unknown): number | undefined | null => (v === undefined ? undefined : isCount(v, AI_REVISION) ? v : null);
const fail = <T>(reason: string): Checked<T> => ({ ok: false, reason });

// Shallow shapes: the replay with the engine (readSavedGame) is what proves a map and its actions.
const isMap = (v: unknown): v is MapDef => isObject(v) && Array.isArray(v.players) && Array.isArray(v.tiles) && isCount(v.width) && isCount(v.height);
const isAction = (v: unknown): v is Action => isObject(v) && isText(v.type, 20);

/** A list of `n` values that each pass `ok`: undefined when absent, false when it does not hold. */
function listOf<T>(v: unknown, n: number, ok: (x: unknown) => x is T): T[] | undefined | false {
  if (v === undefined) return undefined;
  return Array.isArray(v) && v.length === n && v.every(ok) ? v : false;
}
const coOrNone = (v: unknown): v is string | null => v === null || isText(v);

/**
 * The game's setup: every known field is checked, and the setup is kept whole, so a field added
 * later (optional, as the data rules want) carries through and the game replays the same.
 */
function readSetup(v: unknown): Checked<GameSetup> {
  if (!isObject(v) || !isMap(v.map)) return fail('setup');
  const n = v.map.players.length;
  const base = GAMES.find((g) => g === v.base);
  if (!isText(v.mapId) || !base) return fail('setup.map');
  const cos = listOf(v.cos, n, coOrNone);
  const tagCos = listOf(v.tagCos, n, coOrNone);
  const ai = listOf(v.ai, n, (x): x is boolean => typeof x === 'boolean');
  const aiLevel = listOf(v.aiLevel, n, (x): x is (typeof AI_LEVELS)[number] => AI_LEVELS.some((l) => l === x));
  const passive = listOf(v.passive, n, (x): x is boolean => typeof x === 'boolean');
  if (!cos || tagCos === false || ai === false || aiLevel === false || passive === false) return fail('setup.players');
  if (!isInteger(v.seed)) return fail('setup.seed');
  const aiRevision = revisionOf(v.aiRevision);
  if (aiRevision === null) return fail('setup.aiRevision');
  // Not bounded by this version's revision: a newer client's save keeps its own.
  if (v.rulesRevision !== undefined && !isCount(v.rulesRevision, 32767)) return fail('setup.rulesRevision');
  // Only its shape: a fix this version does not know is a newer client's, and stays with its save.
  const { fixBugs } = v;
  if (fixBugs !== undefined && typeof fixBugs !== 'boolean' && !(Array.isArray(fixBugs) && fixBugs.every((id) => isText(id)))) return fail('setup.fixBugs');
  return { ok: true, value: { ...v, mapId: v.mapId, map: v.map, base, cos, seed: v.seed } };
}

/** A ranked game's ticket as the server handed it out. */
function readRanked(v: unknown): RankedGame | null {
  if (!isObject(v) || !isObject(v.ticket) || !isCount(v.startedAt)) return null;
  const t = v.ticket;
  const level = AI_LEVELS.find((l) => l === t.level);
  const aiRevision = revisionOf(t.aiRevision);
  const device = v.device === true;
  // A device's own ticket has no run yet.
  const runId = device && t.runId === '' ? '' : isText(t.runId) ? t.runId : null;
  if (runId === null || !isText(t.mapId) || !isCount(t.version) || !isInteger(t.seed) || !level || aiRevision === null) return null;
  // A ticket from before AI revisions was played against revision 0 (as `loadGame` reads it).
  const fixBugs = readBugFixes(t.fixBugs);
  const ticket: RunTicket = { runId, mapId: t.mapId, version: t.version, seed: t.seed, level, aiRevision: aiRevision ?? 0, ...(fixBugs ? { fixBugs } : {}) };
  return { ticket, startedAt: v.startedAt, ...(isText(v.user) ? { user: v.user } : {}), ...(device ? { device } : {}), ...(isDay(v.dailyOn) ? { dailyOn: v.dailyOn } : {}) };
}

/** A saved game (setup, actions, ranked ticket, start time) that replays with the engine and is not over. */
export function readSavedGame(v: unknown): Checked<SavedGame> {
  if (!isObject(v)) return fail('game');
  const setup = readSetup(v.setup);
  if (!setup.ok) return setup;
  const log = v.log;
  if (!Array.isArray(log) || log.length > MAX_ACTIONS || !log.every(isAction)) return fail('game.log');
  const { startedAt } = v;
  if (startedAt !== undefined && !isCount(startedAt)) return fail('game.startedAt');
  const ranked = v.ranked === undefined ? undefined : readRanked(v.ranked);
  if (ranked === null) return fail('game.ranked');
  if (v.scenes !== undefined && !isSceneList(v.scenes, setup.value.map.dialogues)) return fail('game.scenes');
  try {
    // The engine is the last word on the map and the actions; an unfinished game is all a save holds.
    if (Session.replay(setup.value, log).state.winnerTeam !== null) return fail('game.over');
  } catch {
    return fail('game.replay');
  }
  // Kept whole too; the ticket as read (an older one gets revision 0).
  return { ok: true, value: { ...v, setup: setup.value, log, ...(ranked ? { ranked } : {}) } };
}

/** Mission records: every entry must read (a damaged one refuses the lot: the source is not to be trusted). */
export function readRecords(v: unknown): Checked<Records> {
  if (!isObject(v)) return fail('records');
  const ids = Object.keys(v);
  if (ids.length > MAX_RECORDS || !ids.every((id) => isText(id))) return fail('records.ids');
  const records = parseRecords(v);
  if (Object.keys(records).length !== ids.length || !Object.values(records).every((r) => isText(r.at, 40))) return fail('records.entry');
  return { ok: true, value: records };
}

/**
 * The game as it leaves the device: dialogue read from the player's ROM stays here (as when
 * publishing), and the scenes it has shown are numbered among the scenes that leave with it.
 */
export function outgoingGame(game: SavedGame | null): SavedGame | null {
  if (!game) return null;
  const { map } = game.setup;
  const own = withoutRomDialogues(map);
  const out = { ...game, setup: { ...game.setup, map: own } };
  if (own === map || !game.scenes) return out;
  const kept = (map.dialogues ?? []).flatMap((d, i) => (d.rom ? [] : [i]));
  const scenes = game.scenes.flatMap((i) => {
    const k = kept.indexOf(i);
    return k < 0 ? [] : [k];
  });
  const { scenes: _, ...rest } = out;
  return scenes.length ? { ...out, scenes } : rest;
}

/** What each slot holds on the device. */
export interface SlotData {
  game: SavedGame | null;
  records: Records;
}

/** Each slot's payload, written (`encode`) and read back (`decode`: no game is null, else a game or a refusal). */
export const PAYLOADS: { [S in SaveSlot]: { encode(data: SlotData[S]): Fields; decode(data: Fields): Checked<SlotData[S]> } } = {
  game: {
    encode: (game) => ({ game: outgoingGame(game) }),
    decode: (data) => (data.game === null ? { ok: true, value: null } : readSavedGame(data.game)),
  },
  records: {
    encode: (records) => ({ records }),
    decode: (data) => readRecords(data.records),
  },
};
