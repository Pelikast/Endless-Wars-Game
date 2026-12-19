import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createGame, GAME_RULES, resolveRuleset, withoutRomDialogues } from '@awm/engine';
import { readRom, type RomInfo } from '../src/index.js';

// The luck lock of the original missions, read from their scripts (gbaluck.ts). Shapes only: no text is pinned.
const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));
const load = (name: string): RomInfo | null => (existsSync(romPath(name)) ? readRom(new Uint8Array(readFileSync(romPath(name)))) : null);

const aw1 = load('AdvanceWars1.gba');
const aw2 = load('AdvanceWars2.gba');
const lockOf = (info: RomInfo | null, id: string) => info!.missions.find((m) => m.id === id)!.map.luckLock;
const scenes = (info: RomInfo | null, id: string) => info!.missions.find((m) => m.id === id)!.map.dialogues ?? [];

describe('AW1 luck lock', () => {
  it.skipIf(!aw1)('locks from the first turn the missions whose opening scene sets it', () => {
    expect(lockOf(aw1, 'aw1:129')).toEqual({ day: 1, player: 0 }); // It's War!
    expect(lockOf(aw1, 'aw1:129:hard')).toEqual({ day: 1, player: 0 });
    expect(lockOf(aw1, 'aw1:162')).toEqual({ day: 1, player: 0 }); // Rivals!
  });

  it.skipIf(!aw1)('locks from day 2 the missions that wait for the banner after the computer’s scene, whatever the number of armies', () => {
    expect(lockOf(aw1, 'aw1:132')).toEqual({ day: 2, player: 0 }); // Max Strikes!: scene at day 1 player 2, then the next banner
    expect(lockOf(aw1, 'aw1:130')).toEqual({ day: 2, player: 0 }); // Gunfighter!: its last scene is day 2 player 1's
    expect(lockOf(aw1, 'aw1:159')).toEqual({ day: 2, player: 0 }); // Andy Times Two!: 3 armies
    expect(lockOf(aw1, 'aw1:161')).toEqual({ day: 2, player: 0 }); // The Final Battle!: 4 armies
  });

  it.skipIf(!aw1)('locks Air Ace! from day 4', () => {
    expect(lockOf(aw1, 'aw1:131')).toEqual({ day: 4, player: 0 });
  });

  it.skipIf(!aw1)('never locks the time-limit missions (their script ends the mission before it sets the lock)', () => {
    for (const id of ['aw1:133', 'aw1:150', 'aw1:151', 'aw1:158']) expect(lockOf(aw1, id), id).toBeUndefined();
  });

  it.skipIf(!aw1)('locks 30 of the 34 campaign missions, in both difficulties alike', () => {
    const campaign = aw1!.missions.filter((m) => m.group === 'campaign');
    expect(campaign.filter((m) => !m.hard)).toHaveLength(34);
    expect(campaign.filter((m) => !m.hard && m.map.luckLock)).toHaveLength(30);
    for (const m of campaign.filter((x) => x.hard)) expect(m.map.luckLock, m.id).toEqual(lockOf(aw1, m.id.replace(':hard', '')));
  });

  it.skipIf(!aw1)('has no lock in the War Room and versus maps', () => {
    for (const m of aw1!.missions.filter((x) => x.group === 'warRoom' || x.group === 'versus')) expect(m.map.luckLock, m.id).toBeUndefined();
  });

  it.skipIf(!aw1)('locks Field Training’s first two maps from the start, and Tank Ops when the capture starts on its tile', () => {
    expect(lockOf(aw1, 'aw1:115')).toEqual({ day: 1, player: 0 }); // Troop Orders
    expect(lockOf(aw1, 'aw1:116')).toEqual({ day: 1, player: 0 }); // Terrain Intel
    expect(lockOf(aw1, 'aw1:120')).toEqual({ capture: [12, 8] }); // Tank Ops
    // The other guided lessons set it on events that are not read (docs/research/scripts-audit.md § 2).
    for (const id of ['aw1:118', 'aw1:119', 'aw1:121', 'aw1:122', 'aw1:123', 'aw1:124', 'aw1:125', 'aw1:126', 'aw1:127', 'aw1:128']) expect(lockOf(aw1, id), id).toBeUndefined();
  });

  it.skipIf(!aw1)('keeps the lock when the dialogue read from the ROM is stripped', () => {
    const map = aw1!.missions.find((m) => m.id === 'aw1:132')!.map;
    expect(withoutRomDialogues(map).luckLock).toEqual({ day: 2, player: 0 });
    const s = createGame(map, resolveRuleset(map.rules, GAME_RULES), 1);
    expect(s.luckLocked).toBeUndefined();
    expect(s.luckLock).toEqual({ day: 2, player: 0 });
  });

  it.skipIf(!aw1)('places the scene after a wait for a turn at that turn, not in the briefing', () => {
    // Max Strikes!: a briefing, then a scene that plays as the computer's first turn begins.
    const max = scenes(aw1, 'aw1:132');
    expect(max.map((d) => d.when)).toEqual([{ type: 'start' }, { type: 'turn', day: 1, player: 1 }, { type: 'end', winner: 0 }]);
    // Gunfighter!: also one at day 2 player 1.
    expect(scenes(aw1, 'aw1:130').map((d) => d.when)).toEqual([{ type: 'start' }, { type: 'turn', day: 1, player: 1 }, { type: 'turn', day: 2, player: 0 }, { type: 'end', winner: 0 }]);
    // Three armies: one scene per computer army's first turn.
    expect(scenes(aw1, 'aw1:159').filter((d) => d.when.type === 'turn').map((d) => d.when)).toEqual([{ type: 'turn', day: 1, player: 1 }, { type: 'turn', day: 1, player: 2 }]);
  });
});

describe('AW2 luck lock', () => {
  it.skipIf(!aw2)('locks the 14 missions whose day-1 opening scene sets it, from day 1 player 1', () => {
    const locked = aw2!.missions.filter((m) => !m.hard && m.map.luckLock);
    expect(locked.map((m) => m.index)).toEqual([146, 147, 148, 149, 150, 151, 152, 154, 155, 156, 157, 158, 159, 171]);
    for (const m of locked) expect(m.map.luckLock, m.id).toEqual({ day: 1, player: 0 });
    expect(lockOf(aw2, 'aw2:146:hard')).toEqual({ day: 1, player: 0 });
  });

  it.skipIf(!aw2)('leaves the other missions free', () => {
    for (const id of ['aw2:138', 'aw2:145', 'aw2:153', 'aw2:170']) expect(lockOf(aw2, id), id).toBeUndefined();
    for (const m of aw2!.missions.filter((x) => x.group !== 'campaign')) expect(m.map.luckLock, m.id).toBeUndefined();
  });
});
