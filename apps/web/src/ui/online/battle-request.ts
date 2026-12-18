/**
 * What a New battle draft sends (docs/MATCHES.md § 13): the kind follows the owner's rule, a ROM's map or
 * any computer army makes a battle between devices (`createDevices`), anything else a server-refereed
 * one (`create`). The map is checked as the server will, so a refusal reads the same either way.
 */
import { checkDevicesMap, checkMatchMap, mapFingerprint, MAX_ARMIES, MIN_ARMIES, needsClock, type MatchService, type MatchSummary, type NewDevicesMatchRequest, type NewMatchRequest } from '@awm/online';
import type { RomMission } from '@awm/rom';
import { draftMap, draftSettings, type BattleDraft } from './battle-windows.js';
import { changedTeams, isDevicesBattle, planOf, seatsIssue } from './seats-window.js';

/** The request of a draft, or the refusal's reason (an `online.reasons` key). */
export type BattleRequest = { ok: true; kind: 'referee'; request: NewMatchRequest } | { ok: true; kind: 'devices'; request: NewDevicesMatchRequest } | { ok: false; reason: string };

const refused = (reason: string): BattleRequest => ({ ok: false, reason });

/** Builds the request; `missions`: the ROM missions of this device (a ROM map's fingerprint is made from its own). */
export async function battleRequest(d: BattleDraft, missions: readonly RomMission[]): Promise<BattleRequest> {
  const map = draftMap(d);
  if (!map) return refused('map');
  if (seatsIssue(d.seats) || d.seats.seats.length !== map.players.length) return refused('plan');
  if (map.players.length < MIN_ARMIES || map.players.length > MAX_ARMIES) return refused('armies');
  const settings = draftSettings(d);
  const co = d.co || null;
  const rom = d.map?.rom;
  if (!isDevicesBattle(d.seats, !!rom)) {
    const checked = checkMatchMap(map);
    if (!checked.ok) return refused(checked.reason);
    const mapId = d.map?.mapId;
    const teams = changedTeams(d.seats, map);
    return { ok: true, kind: 'referee', request: { ...(mapId ? { mapId } : { map: checked.value }), settings, co, ...(teams ? { teams } : {}) } };
  }
  const common = { plan: planOf(d.seats, map), seat: d.seats.you, settings, base: map.rules.base, co };
  if (rom) {
    // The server never holds this map: every device proves it owns the same one.
    const mission = missions.find((m) => m.id === rom.missionId);
    if (!mission?.reader) return refused('rom');
    if (needsClock(mission.map)) return refused('clock');
    const fingerprint = await mapFingerprint(rom.game, mission.id, mission.reader, mission.map);
    return { ok: true, kind: 'devices', request: { ...common, source: { rom: fingerprint }, armies: mission.map.players.map((p) => p.army) } };
  }
  const checked = checkDevicesMap(map);
  if (!checked.ok) return refused(checked.reason);
  const mapId = d.map?.mapId;
  return { ok: true, kind: 'devices', request: { ...common, source: mapId ? { mapId } : { map: checked.value } } };
}

/** Makes the battle the request describes. */
export const makeBattle = (service: MatchService, r: Extract<BattleRequest, { ok: true }>): Promise<{ match: MatchSummary; code: string }> =>
  r.kind === 'devices' ? service.createDevices(r.request) : service.create(r.request);
