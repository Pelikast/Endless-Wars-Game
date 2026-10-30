import type { Texture } from 'three';
import { sharpTexture } from './pictures.js';

/**
 * Our own little pixel figures (3x5, drawn here, nothing from the games) for the diorama's hit
 * points and the numbers that pop up, outlined so they read over any ground.
 */
const DIGITS: Record<string, string[]> = {
  '0': ['###', '#.#', '#.#', '#.#', '###'],
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['###', '..#', '###', '#..', '###'],
  '3': ['###', '..#', '.##', '..#', '###'],
  '4': ['#.#', '#.#', '###', '..#', '..#'],
  '5': ['###', '#..', '###', '..#', '###'],
  '6': ['###', '#..', '###', '#.#', '###'],
  '7': ['###', '..#', '.#.', '.#.', '.#.'],
  '8': ['###', '#.#', '###', '#.#', '###'],
  '9': ['###', '#.#', '###', '..#', '###'],
};

/** Height of a line of figures, outline included (pixels). */
export const TEXT_HEIGHT = 7;
/** Width of a line of figures, outline included (pixels). */
export const textWidth = (text: string) => text.length * 4 + 1;

/** Fill and outline: the hit points on a unit, a number popping up after a hit. */
const STYLES = { hp: ['#f8f8f8', '#181830'], pop: ['#f8f8f8', '#c01010'] } as const;

const cache = new Map<string, Texture>();

/** `text` (figures only) in our pixel figures. */
export function pixelText(text: string, style: keyof typeof STYLES): Texture {
  const key = `${style}:${text}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const w = textWidth(text);
  const on = new Uint8Array(w * TEXT_HEIGHT);
  [...text].forEach((ch, i) => {
    (DIGITS[ch] ?? []).forEach((row, y) => [...row].forEach((c, x) => c === '#' && (on[(y + 1) * w + 1 + i * 4 + x] = 1)));
  });
  const [fill, outline] = STYLES[style];
  const c = paintOutlined(on, w, TEXT_HEIGHT, fill, outline);
  const t = sharpTexture(c);
  cache.set(key, t);
  return t;
}

/** A canvas of the `on` pixels (a `w` x `h` mask) in `fill`, with a 1-pixel `outline` around them. */
export function paintOutlined(on: Uint8Array, w: number, h: number, fill: string, outline: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const set = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && on[y * w + x] === 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const near = [-1, 0, 1].some((dy) => [-1, 0, 1].some((dx) => set(x + dx, y + dy)));
      if (!near) continue;
      ctx.fillStyle = set(x, y) ? fill : outline;
      ctx.fillRect(x, y, 1, 1);
    }
  }
  return c;
}

const figures: Texture[] = [];

/** A unit's hit points (1 to 9) as the diorama shows them. */
export function hpFigure(hp: number): Texture {
  return (figures[hp] ??= pixelText(String(hp), 'hp'));
}
