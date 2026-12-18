import type { MapDef } from '@awm/engine';
import { needsClock } from '../maps.js';
import { mapFingerprint, sameFingerprint } from './fingerprint.js';
import type { DeviceSetup } from './types.js';

/** Whether a device's map is the one a battle between devices was made on (docs/MATCHES.md §§ 13.1, 13.4). */

/**
 * Why `map` (the one the device rebuilt from its ROM, or the shared one) is not the battle's, as a
 * short code, or null when it is: `fingerprint` (a ROM source: the map's fingerprint is not the
 * battle's), `plan` (not as many armies as the plan has seats), `armies` (not the armies the
 * battle was made with), `clock` (a real-time limit or a battle satellite: one device's clock
 * decides it, the others cannot replay it).
 */
export async function checkDeviceMap(setup: DeviceSetup, map: MapDef): Promise<string | null> {
  const { source } = setup;
  if ('rom' in source) {
    const own = await mapFingerprint(source.rom.game, source.rom.mission, source.rom.reader, map);
    if (!sameFingerprint(own, source.rom)) return 'fingerprint';
  }
  if (map.players.length !== setup.plan.length) return 'plan';
  if (map.players.length !== setup.armies.length || map.players.some((p, i) => p.army !== setup.armies[i])) return 'armies';
  return needsClock(map) ? 'clock' : null;
}
