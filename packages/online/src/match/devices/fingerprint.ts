import { GAMES, type GameId, type MapDef } from '@awm/engine';
import { canonicalJson } from '../../canonical.js';
import { isMissionId, MAX_READER, romFreeMap, sha256Hex } from '../../missions.js';
import { isInt, isObject } from '../../validate.js';
import type { MapFingerprint } from './types.js';

/**
 * A ROM map's fingerprint (docs/MATCHES.md § 13.1): what the server keeps of a map it never holds,
 * so that a joiner's device proves it owns the same one. Pure, made on the device.
 */

const SHA256_HEX = /^[0-9a-f]{64}$/;

/** The fingerprint of `map` as extracted by reader `reader` for `mission`: its dialogues and name are left out, as `missionHash` does. */
export async function mapFingerprint(game: GameId, mission: string, reader: number, map: MapDef): Promise<MapFingerprint> {
  return { game, mission, reader, hash: await sha256Hex(canonicalJson(romFreeMap(map))) };
}

/** A fingerprint as sent: a known game, one of its missions, a plausible reader version and a SHA-256 in lowercase hexadecimal; else null. */
export function checkFingerprint(raw: unknown): MapFingerprint | null {
  if (!isObject(raw)) return null;
  const game = GAMES.find((g) => g === raw.game);
  if (!game || !isMissionId(raw.mission) || !raw.mission.startsWith(`${game}:`)) return null;
  if (!isInt(raw.reader, 1, MAX_READER) || typeof raw.hash !== 'string' || !SHA256_HEX.test(raw.hash)) return null;
  return { game, mission: raw.mission, reader: raw.reader, hash: raw.hash };
}

/** Two fingerprints are the same only when all four fields are equal. */
export const sameFingerprint = (a: MapFingerprint, b: MapFingerprint): boolean => a.game === b.game && a.mission === b.mission && a.reader === b.reader && a.hash === b.hash;
