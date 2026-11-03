import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GbaRom } from '../src/bytes.js';
import { readDsBolt } from '../src/dsbolt.js';
import { readGbaMeteor } from '../src/gbameteor.js';
import { NdsRom } from '../src/nds.js';
import { readDsSound } from '../src/sound.js';

// Needs the working ROMs in roms/ (ignored by git); only shapes are checked.
const rom = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));
const ds = rom('AdvanceWars3.nds');

describe.each(['AdvanceWars1.gba', 'AdvanceWars2.gba'])('%s: Sturm’s meteor', (name) => {
  it.skipIf(!existsSync(rom(name)))('finds the 64x64 meteor and its colours by the loader’s literal pool', () => {
    const m = readGbaMeteor(new GbaRom(new Uint8Array(readFileSync(rom(name)))));
    expect(m?.tiles.length).toBe(64 * 64 / 2);
    expect(m?.palette).toHaveLength(16);
    // A round rock: its top-left 8x8 tile is clear, its centre painted.
    expect(m!.tiles.subarray(0, 32).every((b) => b === 0)).toBe(true);
    expect(m!.tiles.subarray(27 * 32, 28 * 32).some((b) => b !== 0)).toBe(true);
  });
});

describe.skipIf(!existsSync(ds))('Dual Strike: Von Bolt’s Ex Machina', () => {
  const nds = existsSync(ds) ? new NdsRom(new Uint8Array(readFileSync(ds))) : null;

  it('reads the bolt picture, the struck tile in it and the impact animation', () => {
    const b = readDsBolt(nds!);
    expect(b).toBeDefined();
    // A tall bolt from the top of the layer down to its strike point, which sits on the tile.
    expect(b!.picture).toHaveLength(b!.width * b!.height);
    expect(b!.height).toBeGreaterThan(200);
    expect(b!.width).toBeLessThan(128);
    const [ox, oy] = b!.origin;
    expect(b!.picture[(oy + 8) * b!.width + ox + 8]).not.toBe(0);
    expect(b!.palette).toHaveLength(16);
    // The impact grows over 8 pictures, one 16x16 object at first, centred on the tile.
    expect(b!.impact.animations[0]!.map(([, c]) => c)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(b!.impact.animations[0]!.reduce((n, [f]) => n + f, 0)).toBe(42);
    expect(b!.impact.cells[0]).toEqual([{ x: -8, y: -8, w: 16, h: 16, tile: 0, hflip: false, vflip: false }]);
  });

  it('names the bolt’s two sounds', () => {
    const effects = readDsSound(nds!)!.effects;
    expect(effects['bolt:charge']).toBe(0xe4);
    expect(effects.bolt).toBe(0xe5);
  });
});
