import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readRom, type RomInfo } from '../src/index.js';

// AW1's random weather, switched on by a mission's setup script (gbaweather.ts). Shapes only: no text is pinned.
const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));
const load = (name: string): RomInfo | null => (existsSync(romPath(name)) ? readRom(new Uint8Array(readFileSync(romPath(name)))) : null);

const aw1 = load('AdvanceWars1.gba');
const aw1Eu = load('AdvanceWars1-EU.gba');
const aw2 = load('AdvanceWars2.gba');
const aw2Eu = load('AdvanceWars2-EU.gba');
const randomIds = (info: RomInfo | null) => info!.missions.filter((m) => m.map.randomWeather).map((m) => m.id);

/** The three "Captain Drake!" missions (table entries 148 to 150), normal and hard. */
const DRAKE = ['aw1:147', 'aw1:147:hard', 'aw1:148', 'aw1:148:hard', 'aw1:149', 'aw1:149:hard'];

describe('AW1 random weather', () => {
  it.skipIf(!aw1)('is set on the three Captain Drake! missions in both difficulties, and nowhere else', () => {
    expect(randomIds(aw1)).toEqual(DRAKE);
  });

  it.skipIf(!aw1Eu)('the European build reads the same missions, found by their script bytes', () => {
    expect(randomIds(aw1Eu)).toEqual(DRAKE);
  });

  it.skipIf(!aw1)('leaves an ordinary mission, the other Drake missions and the training maps in fair weather', () => {
    const byId = (id: string) => aw1!.missions.find((m) => m.id === id)!;
    expect(byId('aw1:129').map.randomWeather).toBeUndefined(); // It's War!
    expect(byId('aw1:129:hard').map.randomWeather).toBeUndefined();
    expect(aw1!.missions.filter((m) => m.group === 'training' && m.map.randomWeather)).toEqual([]);
  });

  it.skipIf(!aw1)('no War Room or versus map starts in the random mode: their scripts never call its setter', () => {
    expect(aw1!.missions.filter((m) => (m.group === 'warRoom' || m.group === 'versus') && m.map.randomWeather)).toEqual([]);
  });
});

describe('AW2 has no mission with random weather', () => {
  it.skipIf(!aw2)('no campaign, War Room or versus map sets it (no script calls the mode setters 0x08035538 to 0x08035558)', () => {
    expect(randomIds(aw2)).toEqual([]);
  });
  it.skipIf(!aw2Eu)('nor the European build', () => {
    expect(randomIds(aw2Eu)).toEqual([]);
  });
});
