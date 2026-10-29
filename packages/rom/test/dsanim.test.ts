import { describe, expect, it } from 'vitest';
import { GbaRom } from '../src/bytes.js';
import { animationFrames, objectFromOam, readSpriteFile } from '../src/dsanim.js';

/**
 * A file at 0x02000000: cell set table at byte 4 (sets at bytes 10 and 18: one flipped 16x16
 * object at (-4, -8), tile 5, then none), animation table at byte 8 (the animation at byte 20).
 */
function file(steps: number[]): GbaRom {
  const h = [4, 8, 6, 14, 12, 1, 0x00f8, 0x51fc, 5, 0, ...steps];
  const bytes = new Uint8Array(h.length * 2);
  h.forEach((v, i) => {
    bytes[i * 2] = v & 0xff;
    bytes[i * 2 + 1] = v >> 8;
  });
  return new GbaRom(bytes, 0x02000000);
}

describe('Dual Strike sprite animation files', () => {
  it('reads every object of a cell set with its size and flips, and empty sets', () => {
    const f = readSpriteFile(file([4, 0, 0, 0]), 0x02000000);
    expect(f?.sets).toEqual([[{ x: -4, y: -8, w: 16, h: 16, tile: 5, hflip: true, vflip: false }], []]);
    expect(f?.animations).toEqual([[[4, 0], [0, 0]]]);
  });

  it("keeps an object's palette row when attribute 2 names one, and refuses the shape the hardware has not", () => {
    expect(objectFromOam(0x4000, 0x8000, 0x1005)).toEqual({ x: 0, y: 0, w: 32, h: 16, tile: 5, hflip: false, vflip: false, palette: 1 });
    expect(objectFromOam(0xc000, 0, 0)).toBeNull();
  });

  it('refuses a step showing a cell set that does not exist', () => {
    expect(readSpriteFile(file([4, 7, 0, 0]), 0x02000000)).toBeNull();
  });

  it('skips marking commands and carries the speed fraction like SpriteAnim_Advance', () => {
    const f = { sets: [[], []], animations: [[[0, 128], [3, 0], [3, 1], [1, 0], [0, 1]] as [number, number][]] };
    expect(animationFrames(f, 0)).toEqual([[3, 0], [3, 1], [1, 0]]);
    // 0x133 per unit: 3.6 frames, then 3.6 + 0.6 carried, then 1.2 + 0.2 carried.
    expect(animationFrames(f, 0, 0x133)).toEqual([[3, 0], [4, 1], [1, 0]]);
    // Under a whole frame a step is not shown at all.
    expect(animationFrames(f, 0, 0x40)).toEqual([[1, 1]]);
  });
});
