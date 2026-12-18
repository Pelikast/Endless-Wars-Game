import { ARMIES, GAMES, MAX_SIZE, type Action, type GameId } from '@awm/engine';
import { isInt, isObject, MAX_ACTIONS, type Checked } from '../../validate.js';
import { checkDeviceAction, checkSettings, isCoId, isUuid } from '../fields.js';
import { checkDevicesMap, MAX_ARMIES } from '../maps.js';
import type { MatchOutcome, MatchRequest } from '../types.js';
import { checkFingerprint } from './fingerprint.js';
import { checkSeatPlan } from './plan.js';
import { MAX_TURNS_PER_ARMY } from './walk.js';
import type { DeviceSource, DeviceTurn, SeatPlan } from './types.js';

/**
 * The two requests only battles between devices have (docs/MATCHES.md § 13.3): `createDevices`
 * and `turn`, read field by field with a reason for each refusal. Pure, called by `checkMatchRequest`.
 */

const MAX_TEAM = 3;
/** Turns one chunk may hold: at most `MAX_TURNS_PER_ARMY` for each of the most armies a map has (`walkChunk` checks it against the plan). */
const MAX_CHUNK_TURNS = MAX_ARMIES * MAX_TURNS_PER_ARMY;
/**
 * Actions of one army's turn: a move for each unit and a build for each property, bounded by the
 * tiles of the biggest map (`MAX_SIZE` squared) twice over, and a few powers and swaps.
 */
const MAX_TURN_ACTIONS = 2 * MAX_SIZE * MAX_SIZE + 8;

const bad = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

/** The one source a request names: a fingerprint, a published map's id or an inline map (checked by `checkDevicesMap`). */
function checkSource(v: unknown): Checked<DeviceSource> {
  if (!isObject(v)) return bad('source');
  const named = ['rom', 'mapId', 'map'].filter((k) => v[k] !== undefined);
  if (named.length !== 1) return bad('source');
  if (v.rom !== undefined) {
    const rom = checkFingerprint(v.rom);
    return rom ? { ok: true, value: { rom } } : bad('source');
  }
  if (v.mapId !== undefined) return isUuid(v.mapId) ? { ok: true, value: { mapId: v.mapId } } : bad('source');
  const map = checkDevicesMap(v.map);
  return map.ok ? { ok: true, value: { map: map.value } } : map;
}

/** The armies a ROM source's device names (one `ARMIES` id per seat), or null. */
const checkArmies = (v: unknown): string[] | null => (Array.isArray(v) && v.every((a) => typeof a === 'string' && (ARMIES as readonly string[]).includes(a)) ? v : null);

/** How many armies the map has, as far as the request says: a ROM's device names them, a map has them, a published map's are only known once loaded (the plan's length stands). */
function armyCount(source: DeviceSource, armies: string[] | null, plan: unknown): number {
  if ('rom' in source) return armies?.length ?? 0;
  if ('map' in source) return source.map.players.length;
  return Array.isArray(plan) ? plan.length : 0;
}

function checkCreateDevices(b: Record<string, unknown>): Checked<MatchRequest> {
  const source = checkSource(b.source);
  if (!source.ok) return source;
  const rom = 'rom' in source.value;
  const armies = rom ? checkArmies(b.armies) : null;
  if (rom ? !armies : b.armies !== undefined) return bad('armies');
  const plan: SeatPlan | null = checkSeatPlan(b.plan, armyCount(source.value, armies, b.plan));
  if (!plan) return bad('plan');
  if (!isInt(b.seat, 0, plan.length - 1) || plan[b.seat]?.by !== 'human') return bad('seat');
  const settings = checkSettings(b.settings);
  if (!settings) return bad('settings');
  const base: GameId | undefined = GAMES.find((g) => g === b.base);
  if (!base || ('rom' in source.value && source.value.rom.game !== base)) return bad('base');
  if (!isCoId(b.co) || (b.tagCo !== undefined && !isCoId(b.tagCo))) return bad('co');
  const value = { op: 'createDevices' as const, source: source.value, plan, seat: b.seat, settings, base, ...(armies ? { armies } : {}), co: b.co, ...(b.tagCo !== undefined ? { tagCo: b.tagCo } : {}) };
  return { ok: true, value };
}

/** One army's turn as sent: its seat, its actions (each through `checkDeviceAction`, at most `MAX_TURN_ACTIONS`) and the armies it defeated. */
function checkTurn(v: unknown): DeviceTurn | null {
  if (!isObject(v) || !isInt(v.seat, 0, MAX_ARMIES - 1) || !Array.isArray(v.actions) || !Array.isArray(v.out)) return null;
  if (!v.actions.length || v.actions.length > MAX_TURN_ACTIONS || v.out.length > MAX_ARMIES) return null;
  const actions: Action[] = [];
  for (const a of v.actions) if (checkDeviceAction(a)) actions.push(a);
  const out = v.out.filter((s): s is number => isInt(s, 0, MAX_ARMIES - 1));
  return actions.length === v.actions.length && out.length === v.out.length ? { seat: v.seat, actions, out } : null;
}

/** The end a chunk claims: nothing, or the engine's winner team (null: nobody). */
function checkClaim(v: unknown): MatchOutcome | null | undefined {
  if (v === null) return null;
  return isObject(v) && (v.winnerTeam === null || isInt(v.winnerTeam, 0, MAX_TEAM)) ? { winnerTeam: v.winnerTeam } : undefined;
}

function checkTurnRequest(b: Record<string, unknown>): Checked<MatchRequest> {
  if (!isUuid(b.match)) return bad('match');
  if (!isInt(b.seq, 0, Number.MAX_SAFE_INTEGER)) return bad('seq');
  if (!Array.isArray(b.turns) || !b.turns.length || b.turns.length > MAX_CHUNK_TURNS) return bad('turns');
  const total = b.turns.reduce((n: number, t) => n + (isObject(t) && Array.isArray(t.actions) ? t.actions.length : 0), 0);
  if (total > MAX_ACTIONS) return bad('turns');
  const turns = b.turns.map(checkTurn);
  const ended = checkClaim(b.ended);
  if (ended === undefined) return bad('ended');
  return turns.every((t) => t !== null) ? { ok: true, value: { op: 'turn', match: b.match, seq: b.seq, turns, ended } } : bad('turns');
}

/** A `createDevices` or `turn` request as sent; any other `op` is `checkMatchRequest`'s. */
export function checkDeviceRequest(b: Record<string, unknown>): Checked<MatchRequest> {
  return b.op === 'createDevices' ? checkCreateDevices(b) : checkTurnRequest(b);
}
