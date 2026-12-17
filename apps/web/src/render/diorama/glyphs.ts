import type { Texture } from 'three';
import { pixelCanvas } from '../../brand/pixels.js';
import type { Supply } from '../../game/supply-marks.js';
import { SUPPLY_COLOURS, SUPPLY_ROWS } from '../supply-pictures.js';
import type { CornerMark } from '../theme.js';
import { sharpTexture } from './pictures.js';

/**
 * Our own little pixel figures (3x5, drawn here, nothing from the games) for the diorama's hit
 * points and the numbers that pop up, outlined so they read over any ground; and the marks of a
 * unit's corner (capture, cargo), the classic board's badges in pixels, with its low supplies'.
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
  '?': ['###', '..#', '.##', '...', '.#.'],
};

/** Height of a line of figures, outline included (pixels). */
export const TEXT_HEIGHT = 7;
/** Width of a line of figures, outline included (pixels). */
export const textWidth = (text: string) => text.length * 4 + 1;

/** Fill and outline: the hit points on a unit, a number popping up after a hit. */
const STYLES = { hp: ['#f8f8f8', '#181830'], pop: ['#f8f8f8', '#c01010'] } as const;

const cache = new Map<string, Texture>();

/** `text` (figures and "?" only) in our pixel figures. */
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

/** A unit's hit points badge (1 to 9, or "?": `hpBadge`) as the diorama shows it. */
export const hpFigure = (figure: string): Texture => pixelText(figure, 'hp');

/** The corner marks, 7x7 like the classic board's badges: a cross on ink for a loaded transport, a flag on white for a capture. */
const CORNER_ROWS: Record<CornerMark, string[]> = {
  cargo: ['.kkkkk.', 'kkkwkkk', 'kkkwkkk', 'kwwwwwk', 'kkkwkkk', 'kkkwkkk', '.kkkkk.'],
  capture: ['.wwwww.', 'wkkkwww', 'wkkkkkw', 'wkkkwww', 'wkwwwww', 'wkwwwww', '.wwwww.'],
};
/** Side of a corner mark (pixels). */
export const CORNER_SIZE = 7;

const corners = new Map<CornerMark | Supply, Texture>();

/** A unit's corner mark as the diorama shows it. */
export function cornerFigure(mark: CornerMark): Texture {
  let t = corners.get(mark);
  if (!t) corners.set(mark, (t = sharpTexture(pixelCanvas(CORNER_ROWS[mark], { w: STYLES.hp[0], k: STYLES.hp[1] }))));
  return t;
}

/** The mark of a unit's low supply as the diorama shows it: the classic board's own pixels. */
export function supplyFigure(mark: Supply): Texture {
  let t = corners.get(mark);
  if (!t) corners.set(mark, (t = sharpTexture(pixelCanvas(SUPPLY_ROWS[mark], SUPPLY_COLOURS))));
  return t;
}
