import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { blockPixels, buildingPixels, GbaRom, readRom, spritePixels, terrainBlocks, armyPalette } from '../src/index.js';
import { readAw2 } from '../src/aw2.js';
import { decodeTiles, findTileTable } from '../src/gba.js';

// Needs the working ROM in roms/ (ignored by git); only shapes are checked, never contents.
const path = fileURLToPath(new URL('../../../roms/AdvanceWars2.gba', import.meta.url));
const has = existsSync(path);

describe.skipIf(!has)('AW2 map graphics', () => {
  const bytes = has ? new Uint8Array(readFileSync(path)) : new Uint8Array();
  const art = has ? readRom(bytes).art : undefined;

  it('finds the tileset, blocks, palettes and sprites', () => {
    expect(art).toBeDefined();
    const a = art!;
    expect(a.bgTiles.length).toBeGreaterThanOrEqual(0x300 * 32);
    expect(a.blocks.length).toBe(0x400 * 4);
    expect(a.bgPalettes.map((p) => p.length)).toEqual([128, 128, 128]);
    expect(a.armyPalettes.length).toBe(160);
    expect(Object.keys(a.units).length).toBe(19);
    for (const row of Object.values(a.units)) for (const n of row!) expect(n).toBeLessThan(a.frames[1]!);
    expect(a.unitTiles.length).toBe(a.frames[1]! * 3 * 128);
    const opaque = (px: Uint8ClampedArray) => px.filter((_, i) => i % 4 === 3 && px[i] === 255).length;
    expect(opaque(blockPixels(a, 1))).toBe(256);
    expect(opaque(spritePixels(a, a.units.tank![0]!, armyPalette(a, 0)))).toBeGreaterThan(60);
    expect(opaque(buildingPixels(a, a.buildings.city!, armyPalette(a, -1)))).toBeGreaterThan(60);
  });

  it('draws each map terrain with blocks of the same terrain', () => {
    const rom = new GbaRom(bytes);
    const table = findTileTable(rom)!;
    let same = 0;
    let total = 0;
    readAw2(rom, (ids, w, h) => {
      const { tiles } = decodeTiles(ids, w, table, 4);
      const drawn = terrainBlocks(art!, w, h, (i) => tiles[i]!.terrain);
      for (let i = 0; i < ids.length; i++) {
        const code = table[ids[i]!]! & 0x1f;
        if (code >= 21) continue;
        expect(table[drawn[i]!]! & 0x1f, `tile ${i}`).toBe(code);
        total++;
        if (drawn[i] === ids[i]) same++;
      }
    });
    // Most cells get exactly the block the game's own map uses.
    expect(same / total).toBeGreaterThan(0.9);
  });
});
