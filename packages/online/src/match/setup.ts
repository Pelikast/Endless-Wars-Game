import type { Action, MapDef } from '@awm/engine';
import { rulesFor } from '../game.js';
import { checkPublish, isInt, isKnownCo, isObject, type Checked } from '../validate.js';
import { inviteKey } from './code.js';
import { TURN_HOURS, type MatchRequest, type MatchSettings, type MatchSetup } from './types.js';

/**
 * Checks of what a player sends about a battle (docs/MATCHES.md § 4.2): every field of a request,
 * and the maps a battle may be played on. Pure, reasons instead of exceptions, so the `match` edge
 * function and `LocalMatches` refuse the same things.
 */

const MIN_ARMIES = 2;
const MAX_ARMIES = 4;
/** The map file's bound on funds (`parseMapFile`). */
const MAX_FUNDS = 999_990;
const MAX_CO_ID = 64;
/** Longest order, in characters of JSON: a long path with a full unload fits many times over. */
const MAX_ACTION_CHARS = 4096;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Orders a player sends in a battle. Resigning has its own request; `timeUp` and `laser` are
 * counted by the device's clock, which the server cannot trust (such maps are refused anyway).
 */
const PLAYED_ACTIONS: ReadonlySet<string> = new Set<Action['type']>(['move', 'build', 'power', 'tagPower', 'swap', 'endTurn']);

const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
const isCoId = (v: unknown): v is string | null => v === null || (typeof v === 'string' && v.length <= MAX_CO_ID);

/** The creator's settings: fog, starting funds within the map file's bound, one of the turn limits. */
function checkSettings(v: unknown): MatchSettings | null {
  if (!isObject(v) || typeof v.fog !== 'boolean' || !isInt(v.funds, 0, MAX_FUNDS)) return null;
  const turnHours = TURN_HOURS.find((h) => h === v.turnHours);
  return turnHours === undefined ? null : { fog: v.fog, funds: v.funds, turnHours };
}

/** An order's shape: a known type and a bounded size (the engine then decides whether it is legal). */
function checkAction(v: unknown): v is Action {
  if (!isObject(v) || typeof v.type !== 'string' || !PLAYED_ACTIONS.has(v.type)) return false;
  try {
    return JSON.stringify(v).length <= MAX_ACTION_CHARS;
  } catch {
    // Not plain JSON (a cycle, a BigInt): nothing the game sends.
    return false;
  }
}

/**
 * A map a battle may be played on: whatever may be published (`checkPublish`), with 2 to 4 armies,
 * no objective that needs the device's clock (a real-time limit, the battle satellite's charge) and
 * no army the computer plays (computer armies are postponed: docs/MATCHES.md § 9, decision 4).
 */
export function checkMatchMap(map: unknown): Checked<MapDef> {
  const checked = checkPublish(map);
  if (!checked.ok) return checked;
  const m = checked.value;
  if (m.players.length < MIN_ARMIES || m.players.length > MAX_ARMIES) return { ok: false, reason: 'armies' };
  if (m.satellite || m.objectives?.some((o) => o.type === 'timeLimit')) return { ok: false, reason: 'clock' };
  if (m.players.some((p) => p.ai) || m.scriptedTurns?.length) return { ok: false, reason: 'computer' };
  return checked;
}

/** A seat's CO and tag partner, known to the map's rules (as a ranked game's); null when they are. */
export function checkSeatCos(map: MapDef, co: string | null, tagCo: string | null): string | null {
  const { cos } = rulesFor(map, map.rules.base).rules;
  if (co !== null && !isKnownCo(cos, co)) return 'co';
  if (tagCo !== null && !isKnownCo(cos, tagCo)) return 'co';
  return null;
}

function checkCreate(b: Record<string, unknown>): Checked<MatchRequest> {
  const settings = checkSettings(b.settings);
  if (!settings) return { ok: false, reason: 'settings' };
  if (!isCoId(b.co) || (b.tagCo !== undefined && !isCoId(b.tagCo))) return { ok: false, reason: 'co' };
  const seatCos = { co: b.co, ...(b.tagCo !== undefined ? { tagCo: b.tagCo } : {}) };
  if ((b.mapId === undefined) === (b.map === undefined)) return { ok: false, reason: 'map' };
  if (b.mapId !== undefined) return isUuid(b.mapId) ? { ok: true, value: { op: 'create', mapId: b.mapId, settings, ...seatCos } } : { ok: false, reason: 'map' };
  const map = checkMatchMap(b.map);
  return map.ok ? { ok: true, value: { op: 'create', map: map.value, settings, ...seatCos } } : map;
}

/**
 * A request as sent (`body` of the `match` function): every field checked for type and size,
 * an inline map through `checkMatchMap`, an invitation code as `inviteKey` reads it (the value
 * carries it normalised). A published map (`mapId`) is checked once loaded.
 */
export function checkMatchRequest(body: unknown): Checked<MatchRequest> {
  if (!isObject(body)) return { ok: false, reason: 'request' };
  const b = body;
  switch (b.op) {
    case 'create':
      return checkCreate(b);
    case 'peek':
    case 'join': {
      // Clients before 0.3.0 send their invitation as `token` (a link's 22 symbols, or a code read from one).
      const typed = b.code ?? (b.op === 'join' ? b.token : undefined);
      const code = typeof typed === 'string' ? inviteKey(typed) : null;
      if (code === null) return { ok: false, reason: 'code' };
      if (b.op === 'peek') return { ok: true, value: { op: 'peek', code } };
      if (!isCoId(b.co) || (b.tagCo !== undefined && !isCoId(b.tagCo))) return { ok: false, reason: 'co' };
      return { ok: true, value: { op: 'join', code, co: b.co, ...(b.tagCo !== undefined ? { tagCo: b.tagCo } : {}) } };
    }
    case 'act':
    case 'undo':
      if (!isUuid(b.match)) return { ok: false, reason: 'match' };
      if (!isInt(b.seq, 0, Number.MAX_SAFE_INTEGER)) return { ok: false, reason: 'seq' };
      if (b.op === 'undo') return { ok: true, value: { op: 'undo', match: b.match, seq: b.seq } };
      return checkAction(b.action) ? { ok: true, value: { op: 'act', match: b.match, seq: b.seq, action: b.action } } : { ok: false, reason: 'action' };
    case 'resign':
    case 'rematch':
      return isUuid(b.match) ? { ok: true, value: { op: b.op, match: b.match } } : { ok: false, reason: 'match' };
    default:
      return { ok: false, reason: 'op' };
  }
}

/**
 * The game of a battle: the map with the creator's fog and funds for every army (the map's own
 * per-army funds give way), the seats' COs, and the server's seed (`checkMatchMap` let no computer army in).
 */
export function matchSetup(mapId: string | null, map: MapDef, settings: MatchSettings, cos: { co: string | null; tagCo: string | null }[], seed: number): MatchSetup {
  const players = map.players.map(({ funds: _mapFunds, ...p }) => p);
  return {
    mapId: mapId ?? '',
    map: { ...map, fog: settings.fog, startingFunds: settings.funds, players },
    base: map.rules.base,
    cos: cos.map((c) => c.co),
    tagCos: cos.map((c) => c.tagCo),
    seed,
    settings,
  };
}
