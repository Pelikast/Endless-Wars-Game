import { describe, expect, it } from 'vitest';
import { scriptFrames } from '../src/render/battle/script.js';
import { dioramaQuality } from '../src/render/hd/diorama.js';
import { weatherLight } from '../src/render/hd/light.js';
import { hdFactorFor } from '../src/render/hd/textures.js';

const channels = (c: number) => [(c >> 16) & 255, (c >> 8) & 255, c & 255] as const;
const luma = (c: number) => channels(c).reduce((sum, v, i) => sum + v * [0.3, 0.59, 0.11][i]!, 0);

describe('HD graphics', () => {
  it('enlarges 4 times, 6 times on large high-density screens', () => {
    expect(hdFactorFor(1, 1280, 800)).toBe(4);
    expect(hdFactorFor(3, 393, 852)).toBe(4);
    expect(hdFactorFor(2, 1440, 900)).toBe(6);
    expect(hdFactorFor(1, 2560, 1440)).toBe(4);
  });

  it('keeps the lighter effects for phones', () => {
    expect(dioramaQuality(393, 852)).toBe('light');
    expect(dioramaQuality(852, 393)).toBe('light');
    expect(dioramaQuality(1280, 800)).toBe('full');
  });

  it('lights the board by the weather: rain cold and dark, snow bright, a sandstorm warm', () => {
    const clear = weatherLight('clear');
    const rain = weatherLight('rain');
    const snow = weatherLight('snow');
    const sand = weatherLight('sandstorm');
    expect(luma(rain.tint)).toBeLessThan(luma(clear.tint) - 40);
    const [rr, , rb] = channels(rain.tint);
    expect(rb).toBeGreaterThan(rr);
    expect(snow.veil).toBeGreaterThan(rain.veil);
    const [sr, , sb] = channels(sand.tint);
    expect(sr).toBeGreaterThan(sb + 64);
  });

  it('lists the frames a battle script shows, without its commands', () => {
    expect(scriptFrames([0x0102, 0x0201, 0xfc20, 0x0103, 0xfd00])).toEqual([1, 2]);
    expect(scriptFrames([0xfc21, 0xff00])).toEqual([]);
  });
});
