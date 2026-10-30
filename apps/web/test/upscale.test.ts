import { describe, expect, it } from 'vitest';
import { upscale, type UpscaleFactor } from '../src/rom/upscale.js';

/** A picture from rows of letters: '.' transparent, '#' dark blue, 'o' white, 'r' red. */
const COLOURS: Record<string, [number, number, number, number]> = {
  '.': [0, 0, 0, 0],
  '#': [24, 24, 48, 255],
  o: [248, 248, 248, 255],
  r: [224, 40, 32, 255],
};

function picture(rows: string[]): { px: Uint8ClampedArray; w: number; h: number } {
  const w = rows[0]!.length;
  const px = new Uint8ClampedArray(w * rows.length * 4);
  rows.forEach((row, y) => [...row].forEach((ch, x) => px.set(COLOURS[ch]!, (y * w + x) * 4)));
  return { px, w, h: rows.length };
}

/** Nearest-neighbour magnification: what pixels no edge cuts must look like. */
function nearest(px: Uint8ClampedArray, w: number, h: number, n: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * n * h * n * 4);
  for (let y = 0; y < h * n; y++) for (let x = 0; x < w * n; x++) out.set(px.subarray(((Math.floor(y / n) * w + Math.floor(x / n)) * 4), ((Math.floor(y / n) * w + Math.floor(x / n)) * 4) + 4), (y * w * n + x) * 4);
  return out;
}

/** Each n x n square averaged back to one pixel (premultiplied, like a GPU would). */
function shrink(px: Uint8ClampedArray, w: number, h: number, n: number): number[][] {
  const out: number[][] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sum = [0, 0, 0, 0];
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const o = ((y * n + j) * w * n + x * n + i) * 4;
          const a = px[o + 3]! / 255;
          for (let c = 0; c < 3; c++) sum[c]! += px[o + c]! * a;
          sum[3]! += px[o + 3]!;
        }
      }
      const a = sum[3]! / (n * n);
      out.push([...[0, 1, 2].map((c) => (a ? (sum[c]! / (n * n)) * (255 / a) : 0)), a]);
    }
  }
  return out;
}

const colourSet = (px: Uint8ClampedArray) => {
  const set = new Set<string>();
  for (let o = 0; o < px.length; o += 4) set.add(px.subarray(o, o + 4).join(','));
  return set;
};

describe('pixel-art upscaler', () => {
  it('leaves flat colours, straight edges and a checkerboard as plain squares', () => {
    for (const rows of [['##', '##'], ['#o', '#o'], ['##', 'oo'], ['#o', 'o#'], ['#o#', 'o#o', '#o#']]) {
      const { px, w, h } = picture(rows);
      for (const n of [2, 3, 4, 6] as UpscaleFactor[]) expect(upscale(px, w, h, n)).toEqual(nearest(px, w, h, n));
    }
  });

  it('keeps the square corners of a block (a window stays square)', () => {
    const { px, w, h } = picture(['oooo', 'o##o', 'o##o', 'oooo']);
    expect(upscale(px, w, h, 4)).toEqual(nearest(px, w, h, 4));
  });

  it('rounds a lone pixel into an octagon: each corner takes one whole and two half sub-pixels at 4x', () => {
    const { px, w, h } = picture(['ooo', 'o#o', 'ooo']);
    const out = upscale(px, w, h, 4);
    const at = (x: number, y: number) => [...out.subarray((y * 12 + x) * 4, (y * 12 + x) * 4 + 4)];
    // The centre pixel covers sub-pixels 4..7 both ways.
    expect(at(4, 4)).toEqual(COLOURS.o);
    expect(at(7, 7)).toEqual(COLOURS.o);
    expect(at(5, 5)).toEqual(COLOURS['#']);
    expect(at(5, 4)).toEqual([136, 136, 148, 255]);
    expect(at(4, 5)).toEqual([136, 136, 148, 255]);
    // Its white neighbours are untouched.
    expect(at(3, 4)).toEqual(COLOURS.o);
  });

  it('smooths a staircase with the colours on both sides of the edge only', () => {
    const { px, w, h } = picture(['oooo#', 'ooo##', 'oo###', 'o####']);
    const out = upscale(px, w, h, 4);
    expect(out).not.toEqual(nearest(px, w, h, 4));
    // Blends of dark blue and white only: their luma rises with the share of white.
    for (const c of colourSet(out)) {
      const [r, g, b, a] = c.split(',').map(Number) as [number, number, number, number];
      expect(a).toBe(255);
      expect(r).toBe(g);
      expect(Math.abs(b - (48 + ((r - 24) * 200) / 224))).toBeLessThanOrEqual(1);
    }
  });

  it('fades an outline into transparency without a halo (no colour of the transparent pixels)', () => {
    const { px, w, h } = picture(['....', '.r..', '.rr.', '.rrr']);
    const out = upscale(px, w, h, 4);
    for (const c of colourSet(out)) {
      const [r, g, b, a] = c.split(',').map(Number) as [number, number, number, number];
      if (a > 0) expect([r, g, b]).toEqual([224, 40, 32]);
      else expect([r, g, b]).toEqual([0, 0, 0]);
    }
    expect([...colourSet(out)].some((c) => c.endsWith(',255'))).toBe(true);
    expect([...colourSet(out)].some((c) => !c.endsWith(',255') && !c.endsWith(',0'))).toBe(true);
  });

  it('shrinks back to about the original by averaging, at every factor', () => {
    const { px, w, h } = picture([
      '..####..',
      '.#oooo#.',
      '#oorroo#',
      '#orrrro#',
      '#orrrro#',
      '#oorroo#',
      '.#oooo#.',
      '..####..',
    ]);
    for (const n of [2, 3, 4, 6] as UpscaleFactor[]) {
      const back = shrink(upscale(px, w, h, n), w, h, n);
      let worst = 0;
      let total = 0;
      back.forEach((p, i) => {
        const diff = Math.max(...p.map((v, c) => Math.abs(v - px[i * 4 + c]!)));
        worst = Math.max(worst, diff);
        total += diff;
      });
      // Only the corners an edge cuts move (the outline also spills a quarter pixel into the
      // transparency around it), by at most half their contrast; most pixels come back exact.
      expect(total / back.length).toBeLessThan(32);
      expect(worst).toBeLessThanOrEqual(128);
      expect(back.filter((p, i) => p.every((v, c) => Math.abs(v - px[i * 4 + c]!) < 1)).length).toBeGreaterThanOrEqual(back.length / 2);
    }
  });

  it('magnifies only the inside of a picture given with its surroundings, exactly as the whole', () => {
    const { px, w, h } = picture(['.#o#r.', 'r#oo.#', 'oo#r#o', '#.r.o#', 'o#r#.r', '#oo#r.']);
    const whole = upscale(px, w, h, 4);
    const inside = upscale(px, w, h, 4, 2);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) expect([...inside.subarray((y * 8 + x) * 4, (y * 8 + x) * 4 + 4)]).toEqual([...whole.subarray(((y + 8) * 24 + x + 8) * 4, ((y + 8) * 24 + x + 8) * 4 + 4)]);
  });

  it('is deterministic', () => {
    const { px, w, h } = picture(['.#o#r', 'r#oo.', 'oo#r#', '#.r.o']);
    expect(upscale(px, w, h, 4)).toEqual(upscale(px, w, h, 4));
  });
});
