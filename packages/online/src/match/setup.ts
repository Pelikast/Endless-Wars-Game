import type { MapDef } from '@awm/engine';
import { isInt, isObject, type Checked } from '../validate.js';
import { checkFingerprint } from './devices/fingerprint.js';
import { checkDeviceRequest } from './devices/requests.js';
import { inviteKey } from './code.js';
import { checkAction, checkSettings, isCoId, isUuid } from './fields.js';
import { checkMatchMap } from './maps.js';
import type { MatchRequest, MatchSettings, MatchSetup } from './types.js';

/**
 * Checks of what a player sends about a battle (docs/MATCHES.md § 4.2): every field of a request,
 * and the maps a battle may be played on. Pure, reasons instead of exceptions, so the `match` edge
 * function and `LocalMatches` refuse the same things.
 */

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
 * carries it normalised). A published map (`mapId`) is checked once loaded. The two requests of
 * battles between devices (`createDevices`, `turn`) are read by `checkDeviceRequest`.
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
      const fingerprint = b.fingerprint === undefined ? null : checkFingerprint(b.fingerprint);
      if (b.fingerprint !== undefined && !fingerprint) return { ok: false, reason: 'fingerprint' };
      return { ok: true, value: { op: 'join', code, co: b.co, ...(b.tagCo !== undefined ? { tagCo: b.tagCo } : {}), ...(fingerprint ? { fingerprint } : {}) } };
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
    case 'createDevices':
    case 'turn':
      return checkDeviceRequest(b);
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
