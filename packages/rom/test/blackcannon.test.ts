import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readRom, tallPixels, type ArtKit, type MapLook } from '../src/index.js';
import { composeSideCannons } from '../src/blackcannon.js';

describe('the Black Cannon composed facing left and right', () => {
  it('composes nothing from two drawings that do not differ by a barrel (a hack)', () => {
    const blank = new Uint8Array(48 * 24);
    expect(composeSideCannons(blank, blank, 48)).toBeNull();
  });

  // Needs the working ROMs in roms/ (ignored by git); only shapes are compared, never contents.
  for (const [file, size] of [['AdvanceWars2.gba', 48], ['AdvanceWars3.nds', 64]] as const) {
    const path = fileURLToPath(new URL(`../../../roms/${file}`, import.meta.url));
    describe.skipIf(!existsSync(path))(file, () => {
      const art: ArtKit | undefined = existsSync(path) ? readRom(new Uint8Array(readFileSync(path))).art : undefined;
      const looks = (): (MapLook | undefined)[] => {
        const a = art!;
        if (a.structureSheet) return [a.structureSheet];
        const dry = a.landscapes!;
        return [undefined, { tiles: dry.tiles, palette: dry.palettes.desert! }];
      };
      /** The drawing's colours, one string per pixel. */
      const pixels = (facing: string, look: MapLook | undefined): string[] => {
        const [first, row, w, h] = art!.structures![`blackCannon:${facing}`]!;
        expect([w, h]).toEqual([size, 48]);
        const rgba = tallPixels(art!, first, row, w, h, look);
        return Array.from({ length: w * h }, (_, i) => rgba.subarray(i * 4, i * 4 + 4).join());
      };
      const changed = (a: string[], b: string[]) => a.flatMap((c, i) => (c === b[i] ? [] : [[i % size, Math.floor(i / size)] as const]));

      it('has the four facings, in every look of the ground', () => {
        for (const look of looks()) {
          const [down, left, right] = ['down', 'left', 'right'].map((f) => pixels(f, look)) as [string[], string[], string[]];
          expect(left).not.toEqual(right);
          // Not a mirror image: the light stays top left on the dome, its shadow on the right.
          expect(right).not.toEqual(left.map((_, i) => left[i - (i % size) + size - 1 - (i % size)]));
          // Only the barrel's place changes (Dual Strike's down barrel casts its shadow as far as row 31): the frame's foot and the staircase are those of the drawing facing down.
          for (const side of [left, right]) {
            for (const [x, y] of changed(side, down)) {
              expect(y).toBeGreaterThanOrEqual(10);
              expect(y).toBeLessThan(32);
              expect(Math.abs(x + 0.5 - size / 2)).toBeLessThan(22);
            }
          }
        }
      });

      it('lays the barrel on the side it faces, without the muzzle tip of the drawing facing up', () => {
        for (const look of looks()) {
          const [up, left, right] = ['up', 'left', 'right'].map((f) => pixels(f, look)) as [string[], string[], string[]];
          for (const [side, sign] of [[left, -1], [right, 1]] as const) {
            const barrel = changed(side, up).filter(([, y]) => y >= 10);
            expect(barrel.length).toBeGreaterThan(80);
            const middle = barrel.reduce((sum, [x]) => sum + x + 0.5 - size / 2, 0) / barrel.length;
            expect(middle * sign).toBeGreaterThan(5);
            expect(side.slice(0, 3 * size)).not.toEqual(up.slice(0, 3 * size));
          }
        }
      });
    });
  }
});
