import type { MapDef } from '@awm/engine';
import { checkDeviceMap, type DeviceSetup } from '@awm/online';
import type { RomMission } from '@awm/rom';

/**
 * The map a battle between devices is played on, as this device rebuilds it (docs/MATCHES.md § 13):
 * the mission of its own ROM for a ROM source, the shared map otherwise. The server keeps no ROM text,
 * so a ROM battle takes its name (`RomMission.map.name`) from here.
 */

export type DeviceMap = { map: MapDef } | { reason: string };

/** Why this device cannot open a battle, as the player is told: the message key (`match.device.*`). */
export class BattleRefusal extends Error {
  constructor(readonly key: string) {
    super(key);
  }
}

/**
 * The battle's map on this device, or the reason it cannot be played here: `missing` (the ROM
 * mission is not on this device: its game is not imported), or what `checkDeviceMap` finds (another
 * version, region or reader of the ROM gives another map, the plan, the armies, a clock).
 */
export async function deviceMapFor(setup: DeviceSetup, missions: readonly RomMission[]): Promise<DeviceMap> {
  const { source } = setup;
  const map = 'rom' in source ? missions.find((m) => m.id === source.rom.mission)?.map : source.map;
  if (!map) return { reason: 'missing' };
  const reason = await checkDeviceMap(setup, map);
  return reason ? { reason } : { map };
}

/** The refusal a reason of `deviceMapFor` stands for, with the message that tells the player what to do. */
export function refusalFor(setup: DeviceSetup, reason: string): BattleRefusal {
  const { source } = setup;
  if (reason === 'missing' && 'rom' in source) return new BattleRefusal(`match.device.noGame.${source.rom.game}`);
  return new BattleRefusal(reason === 'fingerprint' ? 'match.device.otherRom' : 'match.device.cannot');
}
