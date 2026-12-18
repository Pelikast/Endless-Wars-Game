import type { MapDef } from '@awm/engine';
import { mapFingerprint, type DeviceSetup } from '@awm/online';
import type { RomMission } from '@awm/rom';
import { describe, expect, it } from 'vitest';
import { BattleRefusal, deviceMapFor, refusalFor } from '../src/game/device-map.js';
import { ann, PLAN, server, startBattle, threeArmies } from './device-battle.js';

/** Which map a battle between devices opens on, on this device: the mission of its own ROM, the shared map, or the reason it cannot. */

const MISSION = 'aw2:140';

function missionOn(map: MapDef, id = MISSION): RomMission {
  return { id, game: 'aw2', group: 'versus', index: 140, name: 'Sea Ball', hard: false, map, coChoice: [], structures: [], issues: [], playable: true };
}

/** The battle's setup as the server keeps it, for a ROM map as extracted on the creator's device. */
async function romSetup(map: MapDef): Promise<DeviceSetup> {
  const { as } = server();
  const source = { rom: await mapFingerprint('aw2', MISSION, 3, map) };
  const created = await as(ann).createDevices({ source, plan: PLAN, seat: 1, settings: { fog: false, funds: 1000, turnHours: 24 }, base: 'aw2', armies: ['orangeStar', 'blueMoon', 'greenEarth'], co: null });
  return (await as(ann).devicesLog(created.match.id)).setup;
}

describe('the map of a battle between devices', () => {
  it('is the mission of this device\'s own ROM for a ROM battle, under the mission\'s name', async () => {
    const setup = await romSetup(threeArmies());
    const found = await deviceMapFor(setup, [missionOn({ ...threeArmies(), name: 'Sea Ball' })]);
    expect(found).toMatchObject({ map: { name: 'Sea Ball', players: threeArmies().players } });
  });

  it('cannot be had when the game is not imported on this device', async () => {
    const setup = await romSetup(threeArmies());
    expect(await deviceMapFor(setup, [])).toEqual({ reason: 'missing' });
    expect(await deviceMapFor(setup, [missionOn(threeArmies(), 'aw2:141')])).toEqual({ reason: 'missing' });
  });

  it('cannot be had when the ROM gives another map (another version, region or reader)', async () => {
    const setup = await romSetup(threeArmies());
    const other = threeArmies();
    other.units.pop();
    expect(await deviceMapFor(setup, [missionOn(other)])).toEqual({ reason: 'fingerprint' });
  });

  it('is the shared map for a battle on a map the server keeps, with no ROM needed', async () => {
    const { as, id, map } = await startBattle(false);
    const { setup } = await as(ann).devicesLog(id);
    expect(await deviceMapFor(setup, [])).toEqual({ map });
  });

  it('is refused with a message that tells the player what to do', async () => {
    const setup = await romSetup(threeArmies());
    expect(refusalFor(setup, 'missing')).toEqual(new BattleRefusal('match.device.noGame.aw2'));
    expect(refusalFor(setup, 'fingerprint').key).toBe('match.device.otherRom');
    for (const reason of ['plan', 'armies', 'clock']) expect(refusalFor(setup, reason).key).toBe('match.device.cannot');
  });
});
