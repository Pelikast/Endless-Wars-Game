import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createGame, GAME_RULES, resolveRuleset } from '@awm/engine';
import { readRom, RomError, type RomInfo } from '../src/index.js';

// Working ROMs live in roms/ (ignored by git, see CLAUDE.md). Tests skip without them
// and only check the shape of what is extracted, never its contents.
const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));
const load = (name: string): RomInfo | null =>
  existsSync(romPath(name)) ? readRom(new Uint8Array(readFileSync(romPath(name)))) : null;

function checkMissions(info: RomInfo) {
  for (const m of info.missions) {
    const map = m.map;
    expect(map.tiles.length, m.id).toBe(map.width * map.height);
    expect(map.players.length).toBeGreaterThanOrEqual(2);
    for (const u of map.units) {
      expect(u.owner).toBeLessThan(map.players.length);
      expect(u.x).toBeLessThan(map.width);
      expect(u.y).toBeLessThan(map.height);
    }
    for (const t of map.tiles) if (t.owner != null) expect(t.owner).toBeLessThan(map.players.length);
    const rules = resolveRuleset(map.rules, GAME_RULES);
    const s = createGame(map, rules, 1);
    expect(s.players.length).toBe(map.players.length);
  }
}

describe('readRom', () => {
  it('rejects files that are not Advance Wars ROMs', () => {
    expect(() => readRom(new Uint8Array(4096))).toThrow(RomError);
    const fake = new Uint8Array(0x200000);
    fake[0xb2] = 0x96;
    fake.set([...'ZELDA'].map((c) => c.charCodeAt(0)), 0xac);
    expect(() => readRom(fake)).toThrowError(/Unknown GBA game/);
  });

  const aw2 = load('AdvanceWars2.gba');
  it.skipIf(!aw2)('extracts the AW2 campaign, War Room and versus maps', () => {
    const info = aw2!;
    expect(info.game).toBe('aw2');
    const campaign = info.missions.filter((m) => m.group === 'campaign' && !m.hard);
    expect(campaign.length).toBe(42);
    expect(info.missions.filter((m) => m.group === 'warRoom').length).toBeGreaterThan(20);
    expect(info.missions.some((m) => m.hard)).toBe(true);
    expect(campaign.some((m) => m.map.fog)).toBe(true);
    expect(campaign.filter((m) => m.structures.length > 0).length).toBeGreaterThan(10);
    expect(campaign.every((m) => m.chapter)).toBe(true);
    // Most missions deploy units from the table; the others do it by script.
    expect(campaign.filter((m) => m.map.units.length > 0).length).toBeGreaterThan(35);
    checkMissions(info);
  });

  it.skipIf(!aw2)('follows pointers when a hack moves the map table and a map', () => {
    const src = new Uint8Array(readFileSync(romPath('AdvanceWars2.gba')));
    const original = aw2!.missions.find((m) => m.group === 'campaign')!;
    // Find the table again through the first campaign entry's map pointer.
    const view = new DataView(src.buffer);
    let entry = -1;
    for (let o = 0; o < src.length - 4 && entry < 0; o += 4) {
      const p = view.getUint32(o, true);
      if (p >= 0x08000000 && p < 0x08000000 + src.length && o >= 0x2c) {
        const e = o - 0x2c;
        if (src[e + 0x1a] === 1 && src[e + 0x18] === original.map.players.length && view.getUint32(e + 0x30, true) === 0
          && view.getUint32(e + 0x34, true) !== 0 && view.getUint16(e + 0x1a, true) === 1) entry = e;
      }
    }
    expect(entry).toBeGreaterThan(0);
    // Move the whole table and the first campaign map into a 1 MB extension, wipe the originals.
    const start = entry - (original.index - 1) * 0x5c;
    const size = 200 * 0x5c;
    const rom = new Uint8Array(src.length + 0x100000);
    rom.set(src);
    const newTable = src.length + 0x1000;
    rom.set(src.subarray(start, start + size), newTable);
    rom.fill(0, start, start + size);
    const mapAt = view.getUint32(entry + 0x2c, true) - 0x08000000;
    const mapSize = (view.getUint32(mapAt, true) >>> 8) + 0x400;
    const newMap = src.length + 0x80000;
    rom.set(src.subarray(mapAt, mapAt + mapSize), newMap);
    rom.fill(0, mapAt, mapAt + 4);
    new DataView(rom.buffer).setUint32(newTable + (original.index - 1) * 0x5c + 0x2c, 0x08000000 + newMap, true);
    const moved = readRom(rom).missions.find((m) => m.id === original.id)!;
    expect(moved.map).toEqual(original.map);
  });

  const aw1 = load('AdvanceWars1.gba');
  it.skipIf(!aw1)('extracts the AW1 campaign, Field Training and War Room maps', () => {
    const info = aw1!;
    expect(info.game).toBe('aw1');
    const campaign = info.missions.filter((m) => m.group === 'campaign' && !m.hard);
    expect(campaign.length).toBe(34);
    expect(info.missions.filter((m) => m.group === 'training' && !m.hard).length).toBe(14);
    expect(campaign.filter((m) => m.map.units.length > 0).length).toBe(33);
    expect(campaign.some((m) => m.map.fog)).toBe(true);
    checkMissions(info);
  });

  const ds = existsSync(romPath('AdvanceWars3.nds')) ? readFileSync(romPath('AdvanceWars3.nds')) : null;
  it.skipIf(!ds)('says Dual Strike is not supported yet', () => {
    expect(() => readRom(new Uint8Array(ds!))).toThrowError(/not supported/);
  });
});
