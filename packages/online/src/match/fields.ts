import type { Action } from '@awm/engine';
import { isInt, isObject } from '../validate.js';
import { TURN_HOURS, type MatchSettings } from './types.js';

/**
 * The field checks every battle request shares (docs/MATCHES.md § 4.2, § 13.3): identifiers, the
 * creator's settings and the shape of an order. Pure, `null` or `false` instead of exceptions.
 */

/** The map file's bound on funds (`parseMapFile`). */
const MAX_FUNDS = 999_990;
const MAX_CO_ID = 64;
/** Longest order, in characters of JSON: a long path with a full unload fits many times over. */
const MAX_ACTION_CHARS = 4096;
/** The same with the AW1 computer's memory (`Action.memo`), which a device battle's chunk holds: it lists up to a tile per property of the map. */
const MAX_COMPUTER_ACTION_CHARS = 32_768;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Orders a player sends in a server-refereed battle. Resigning has its own request; `timeUp` and
 * `laser` are counted by the device's clock, which the server cannot trust (such maps are refused anyway).
 */
const PLAYED_ACTIONS: ReadonlySet<string> = new Set<Action['type']>(['move', 'build', 'power', 'tagPower', 'swap', 'endTurn']);

/** What a device's chunk may hold: the played orders, the clock's own (`timeUp`, `laser`) and a resignation. */
const DEVICE_ACTIONS: ReadonlySet<string> = new Set<string>([...PLAYED_ACTIONS, 'timeUp', 'laser', 'resign']);

export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
export const isCoId = (v: unknown): v is string | null => v === null || (typeof v === 'string' && v.length <= MAX_CO_ID);

/** The creator's settings: fog, starting funds within the map file's bound, one of the turn limits. */
export function checkSettings(v: unknown): MatchSettings | null {
  if (!isObject(v) || typeof v.fog !== 'boolean' || !isInt(v.funds, 0, MAX_FUNDS)) return null;
  const turnHours = TURN_HOURS.find((h) => h === v.turnHours);
  return turnHours === undefined ? null : { fog: v.fog, funds: v.funds, turnHours };
}

function checkOrder(v: unknown, allowed: ReadonlySet<string>, maxChars: number): v is Action {
  if (!isObject(v) || typeof v.type !== 'string' || !allowed.has(v.type)) return false;
  try {
    return JSON.stringify(v).length <= maxChars && JSON.stringify({ ...v, memo: undefined }).length <= MAX_ACTION_CHARS;
  } catch {
    // Not plain JSON (a cycle, a BigInt): nothing the game sends.
    return false;
  }
}

/** An order's shape: a known type and a bounded size (the engine then decides whether it is legal). */
export const checkAction = (v: unknown): v is Action => checkOrder(v, PLAYED_ACTIONS, MAX_ACTION_CHARS);

/** The same for an order inside a device battle's chunk (`DEVICE_ACTIONS`): the devices' engines decide whether it is legal. */
export const checkDeviceAction = (v: unknown): v is Action => checkOrder(v, DEVICE_ACTIONS, MAX_COMPUTER_ACTION_CHARS);
