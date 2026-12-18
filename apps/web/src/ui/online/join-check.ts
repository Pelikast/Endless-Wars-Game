/**
 * Whether this device can join a battle between devices before its CO is chosen (docs/MATCHES.md § 13.3):
 * for a ROM map it needs the same mission in its own ROM, and a map whose fingerprint is the battle's.
 */
import { mapFingerprint, sameFingerprint, type MapFingerprint, type MatchPreview } from '@awm/online';
import type { RomMission } from '@awm/rom';

export interface JoinCheck {
  /** The mission on this device (a ROM battle: the server keeps no name for it). */
  mission?: RomMission;
  /** This device's own fingerprint of the map, sent with the join (equal to the battle's). */
  fingerprint?: MapFingerprint;
  /** The `match.device` message key saying why this device cannot play the battle (absent: it can). */
  blocked?: string;
}

/** Checks a found battle against this device's missions; a battle with no fingerprint needs nothing from the ROM. */
export async function checkJoin(p: MatchPreview, missions: readonly RomMission[]): Promise<JoinCheck> {
  const wanted = p.fingerprint;
  if (!wanted) return {};
  const mission = missions.find((m) => m.id === wanted.mission);
  if (!mission) return { blocked: `match.device.noGame.${wanted.game}` };
  // The battle's reader number, as `checkDeviceMap` makes it: a map read by another reader hashes differently.
  const own = await mapFingerprint(wanted.game, mission.id, wanted.reader, mission.map);
  return sameFingerprint(own, wanted) ? { mission, fingerprint: own } : { mission, blocked: 'match.device.otherRom' };
}
