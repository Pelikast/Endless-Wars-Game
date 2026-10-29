import { DAY_BAND_SIZE, type DayKit } from '@awm/rom';
import { UI } from '../../brand/pixels.js';
import { ARMY_COLOURS, putRgb, tilePicture } from '../battle/pictures.js';
import type { Placed } from '../capture/pictures.js';
import { dayDigits } from './timeline.js';

/** The banner's pictures for one day: the disc (256x256) and the sprites, placed on the 256x192 screen. */
export interface DayPictures {
  band: HTMLCanvasElement;
  sprites: Placed[];
}

/** `DayBanner_Init` / `_HoldUpdate`: the word is 104 pixels wide (3 sprites 32 apart), each digit 28; all centred, at y 80. */
const WORD_WIDTH = 104;
const DIGIT_WIDTH = 28;
const SPRITE_TOP = 80;
const WORD_SPRITES = 3;
const SPRITE_BYTES = 16 * 32;
const BLACK_HOLE = 4;

/** Dual Strike's banner in the army's colours (`army`: `ARMY_ORDER` index; Black Hole has its own disc). */
export function romDayPictures(kit: DayKit, army: number, day: number): DayPictures | null {
  const palette = kit.palettes[army] ?? kit.palettes[0];
  if (!palette) return null;
  const pixels = kit.bands[army === BLACK_HOLE ? 1 : 0];
  const band = document.createElement('canvas');
  band.width = band.height = DAY_BAND_SIZE;
  const img = new ImageData(DAY_BAND_SIZE, DAY_BAND_SIZE);
  pixels.forEach((v, i) => {
    if (v) putRgb(img.data, i * 4, palette[v] ?? 0);
  });
  band.getContext('2d')!.putImageData(img, 0, 0);
  const digits = dayDigits(day);
  const left = 128 - ((digits.length * DIGIT_WIDTH + WORD_WIDTH) >> 1);
  const sprite = (index: number) => tilePicture(kit.sprites.subarray(index * SPRITE_BYTES), 4, 4, palette);
  const sprites: Placed[] = [
    ...Array.from({ length: WORD_SPRITES }, (_, i) => ({ image: sprite(i), x: left + i * 32, y: SPRITE_TOP })),
    ...digits.map((d, j) => ({ image: sprite(WORD_SPRITES + d), x: left + WORD_WIDTH + j * DIGIT_WIDTH, y: SPRITE_TOP })),
  ];
  return { band, sprites };
}

/** Ours: a disc in the army's colour with a star, and the translated line in our pixel font, a sprite per letter. */
export function drawnDayPictures(army: number, line: string): DayPictures {
  const colour = ARMY_COLOURS[army] ?? ARMY_COLOURS[0]!;
  const band = document.createElement('canvas');
  band.width = band.height = DAY_BAND_SIZE;
  const g = band.getContext('2d')!;
  // Drawn pixel by pixel, so every edge stays sharp: outline, army colour, white face, our star.
  const img = new ImageData(DAY_BAND_SIZE, DAY_BAND_SIZE);
  const rings: [number, string][] = [[118, '#f8f8f8'], [114, colour], [108, '#f8f8f8']];
  const star = starPoints(128, 176);
  for (let y = 0; y < DAY_BAND_SIZE; y++)
    for (let x = 0; x < DAY_BAND_SIZE; x++) {
      const d = Math.hypot(x - 127.5, y - 127.5);
      const hex = inside(star, x + 0.5, y + 0.5) ? colour : rings.filter(([r]) => d <= r).at(-1)?.[1];
      if (hex) img.data.set([1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16)).concat(255), (y * DAY_BAND_SIZE + x) * 4);
    }
  g.putImageData(img, 0, 0);
  const font = "32px 'Tiny5', monospace";
  g.font = font;
  const chars = [...line];
  const widths = chars.map((c) => Math.ceil(g.measureText(c).width));
  let x = 128 - (widths.reduce((a, b) => a + b, 0) >> 1);
  const sprites = chars.map((c, i) => {
    const w = Math.max(1, widths[i] ?? 1);
    const cell = document.createElement('canvas');
    cell.width = w + 2;
    cell.height = 36;
    const cg = cell.getContext('2d')!;
    cg.font = font;
    cg.textBaseline = 'top';
    cg.fillStyle = UI.ink;
    cg.fillText(c, 2, 4);
    cg.fillStyle = colour;
    cg.fillText(c, 0, 2);
    const placed = { image: cell, x, y: SPRITE_TOP - 2 };
    x += w;
    return placed;
  });
  return { band, sprites };
}

/** A five-pointed star of radius 20, our emblem at the bottom of the disc. */
function starPoints(cx: number, cy: number): [number, number][] {
  return Array.from({ length: 10 }, (_, i) => {
    const r = i % 2 ? 8 : 20;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });
}

/** Even-odd rule: whether (x, y) falls inside the polygon. */
function inside(poly: [number, number][], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
