import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { backdropRgba, layoutLayer, readDsUi, resParts, UI_VERSION } from '../src/ui.js';
import { NdsRom } from '../src/nds.js';
import { M4a } from '../src/m4a.js';
import { readDsSound, readGbaSound } from '../src/sound.js';

describe('res files and layers', () => {
  it('splits LZ77 parts and the raw tail', () => {
    // "AB" as literals, padded to 4 bytes, then two raw bytes.
    const data = new Uint8Array([0x10, 2, 0, 0, 0x00, 65, 66, 0, 7, 9]);
    const parts = resParts(data)!;
    expect(parts.map((p) => [...p])).toEqual([[65, 66], [7, 9]]);
  });

  it('lays out flipped 4bpp tiles with their palette bank', () => {
    const tiles = new Uint8Array(32);
    tiles[0] = 0x21; // pixels 0 and 1 of row 0: colours 1 and 2
    const map = new Uint8Array(2048);
    map[0] = 0;
    map[1] = 0x14; // bank 1, horizontal flip
    const px = layoutLayer(tiles, map, 4, 256, 8);
    expect([px[7], px[6], px[5]]).toEqual([17, 18, 0]);
  });
});

// Needs the working ROMs in roms/ (ignored by git); only shapes are checked, never contents.
const ds = fileURLToPath(new URL('../../../roms/AdvanceWars3.nds', import.meta.url));
describe.skipIf(!existsSync(ds))('Dual Strike title', () => {
  it('reads the menu wallpaper and the title music', () => {
    const nds = new NdsRom(new Uint8Array(readFileSync(ds)));
    const kit = readDsUi(nds);
    expect(kit.version).toBe(UI_VERSION);
    const b = kit.backdrop!;
    expect([b.width, b.height, b.pixels.length, b.palette.length]).toEqual([320, 192, 320 * 192, 256]);
    // A picture, not a flat colour.
    expect(new Set(b.pixels).size).toBeGreaterThan(100);
    expect(backdropRgba(b).length).toBe(320 * 192 * 4);
    expect(readDsSound(nds)!.songs.title).toBeGreaterThan(0);
  });
});

for (const game of ['aw1', 'aw2'] as const) {
  const path = fileURLToPath(new URL(`../../../roms/AdvanceWars${game === 'aw1' ? 1 : 2}.gba`, import.meta.url));
  describe.skipIf(!existsSync(path))(`${game} title music`, () => {
    it('keeps the title song', () => {
      const rom = new Uint8Array(readFileSync(path));
      const kit = readGbaSound(rom, game)!;
      expect(kit.songs.title).toBe(216);
      expect(kit.m4aSongs[216]).toBeTruthy();
      expect(new M4a(rom).song(216)).toBeTruthy();
    });
  });
}
