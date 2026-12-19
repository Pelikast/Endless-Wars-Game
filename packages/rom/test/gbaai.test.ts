import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseMapFile } from '@awm/engine';
import { GbaRom } from '../src/bytes.js';
import { findProfileTables } from '../src/gbaai.js';
import { readRom, type RomInfo } from '../src/index.js';

// The GBA computer player's data carried by the maps (docs/research/gba-ai/build.md, aw1.md § 3).
// Working ROMs live in roms/ (ignored by git); the ROM tests skip without them.
const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));
const load = (name: string): RomInfo | null => (existsSync(romPath(name)) ? readRom(new Uint8Array(readFileSync(romPath(name)))) : null);
const aw1 = load('AdvanceWars1.gba');
const aw2 = load('AdvanceWars2.gba');

const mission = (info: RomInfo, name: string) => info.missions.find((m) => m.name === name && m.group === 'campaign' && !m.hard)!.map;

describe('GBA AI profiles and modes', () => {
  it('finds no profile tables in a ROM without the profile load', () => {
    expect(findProfileTables(new GbaRom(new Uint8Array(0x1000)), 'aw1')).toBeNull();
    expect(findProfileTables(new GbaRom(new Uint8Array(0x1000)), 'aw2')).toBeNull();
  });

  it.skipIf(!aw1)("gives each AW1 army the record of its mission and CO: Olaf's 20 in It's War!", () => {
    const war = mission(aw1!, "It's War!");
    expect(war.players[1]!.gbaAiProfile).toMatchObject({ record: 20, co: 'aw1:olaf', rows: { tank: { risk: 100, careful: 0 } } });
    expect(war.players[1]!.gbaAiProfile!.baseRecord).toBeUndefined();
    // AW1 reads the 7 mode thresholds too (0x08067B78).
    expect(war.players[1]!.gbaAiProfile!.rows.tank!.modes).toHaveLength(7);
    const twins = mission(aw1!, 'Andy Times Two!');
    expect(twins.players.slice(1).map((p) => [p.co, p.gbaAiProfile?.record])).toEqual([['aw1:eagle', 31], ['aw1:andy', 7]]);
    // The first versus maps add a base record (entry +0x22); every army has a profile.
    expect(aw1!.missions.find((m) => m.id === 'aw1:0')!.map.players[1]!.gbaAiProfile!.baseRecord).toBeDefined();
    expect(aw1!.missions.every((m) => m.map.players.every((p) => p.gbaAiProfile))).toBe(true);
  });

  it.skipIf(!aw1)("reads an AW1 placed unit's mode from byte 10 of its line (0x08018958 copies it to +0x0B)", () => {
    // Max Strikes!, hard campaign (aw1:132:hard, the researcher's emulator state, docs/research/gba-ai/aw1.md § 2):
    // Olaf's ships, tanks, artillery and mechs are modes 4 and 3, only five of his units are mode 0 and wait for the player.
    const olaf = aw1!.missions.find((m) => m.id === 'aw1:132:hard')!.map.units.filter((u) => u.owner === 1);
    const tally = new Map<number | undefined, number>();
    for (const u of olaf) tally.set(u.aiMode, (tally.get(u.aiMode) ?? 0) + 1);
    expect([...tally].sort()).toEqual([[0, 5], [3, 2], [4, 11]]);
    expect(olaf.filter((u) => u.type === 'battleship').map((u) => u.aiMode)).toEqual([4, 4, 4, 4]);
    // Every placed AW1 unit has a mode the computer knows (the other bytes of the line are 0).
    const units = aw1!.missions.flatMap((m) => m.map.units);
    expect(units.length).toBeGreaterThan(1000);
    expect(units.every((u) => u.aiMode !== undefined)).toBe(true);
    expect(new Set(units.map((u) => u.aiMode)).size).toBeGreaterThan(1);
  });

  it.skipIf(!aw2)('gives each AW2 campaign mission one record whatever the CO, and reads the modes of its units', () => {
    const show = mission(aw2!, 'Show Stopper');
    expect(show.players.map((p) => p.gbaAiProfile?.record)).toEqual([25, 25]);
    expect(show.players[1]!.gbaAiProfile).toMatchObject({ co: 'aw2:adder', rows: { tank: { risk: 100, careful: 0 } } });
    expect(show.players[1]!.gbaAiProfile!.rows.tank!.modes).toHaveLength(7);
    // Mode 1 (sub_0805AD90: march on the enemy HQ): the five soldiers by Black Hole's HQ.
    const foul = mission(aw2!, 'Foul Play');
    expect(foul.units.filter((u) => u.aiMode === 1).map((u) => u.type).sort()).toEqual(['infantry', 'infantry', 'mech', 'mech', 'mech']);
    const modes = new Set(aw2!.missions.flatMap((m) => m.map.units.map((u) => u.aiMode)));
    expect([...modes].sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it.skipIf(!aw2)('picks the versus record by the facility mix: an airport, a port, both or neither', () => {
    const has = (m: { map: { tiles: { terrain: string }[] } }, terrain: string) => m.map.tiles.some((t) => t.terrain === terrain);
    const byMix = new Map<number, Set<number>>();
    for (const m of aw2!.missions.filter((m) => m.group === 'versus' && m.map.players[0]!.co === 'aw2:nell')) {
      const mix = (has(m, 'airport') ? 1 : 0) | (has(m, 'port') ? 2 : 0);
      byMix.set(mix, (byMix.get(mix) ?? new Set()).add(m.map.players[0]!.gbaAiProfile!.record));
    }
    expect(byMix.size).toBeGreaterThan(1);
    expect([...byMix.values()].every((records) => records.size === 1)).toBe(true);
    expect(new Set([...byMix.values()].flatMap((records) => [...records])).size).toBe(byMix.size);
  });

  it.skipIf(!aw1 || !aw2)('keeps every mode and profile through the map file checks (what a published map carries)', () => {
    for (const m of [...aw1!.missions, ...aw2!.missions]) {
      const parsed = parseMapFile(JSON.stringify(m.map));
      expect(parsed.players.map((p) => p.gbaAiProfile), m.id).toEqual(m.map.players.map((p) => p.gbaAiProfile));
      expect(parsed.units.map((u) => u.aiMode), m.id).toEqual(m.map.units.map((u) => u.aiMode));
    }
  });
});
