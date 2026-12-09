import { ease } from '../power/timeline.js';

/**
 * Dual Strike's "DAY N" banner, frame by frame (sturmds `DayBanner_OpenUpdate`, `_HoldUpdate`,
 * `_CloseUpdate`): the disc slides in from the bottom right as it fades in to 12/16, the
 * sprites unfold one after the other, they hold, then fold away last first as the disc slides
 * off to the top left. Pure: the scene draws what this says, 60 frames a second.
 */

/** Frames between the starts of two sprites, and to unfold or fold one. */
const STAGGER = 6;
const GROW = 16;
const HOLD = 32;

export interface DayFrame {
  /** How opaque the disc is (`blendEva` / 16). */
  alpha: number;
  /** Layer 0's scroll: the screen's pixel (x, y) shows the disc's (x + scroll x, y + scroll y). */
  scroll: [number, number];
  /** Each sprite's horizontal and vertical scale (1: its size), null while hidden. */
  sprites: ([number, number] | null)[];
}

/** Frames of one phase for `count` sprites (the word's, then the digits). */
const phase = (count: number) => count * STAGGER + GROW;

export function dayFrames(count: number): number {
  return 2 * phase(count) + HOLD;
}

/** The banner `frame` frames in (0 is its first frame), null once it is over. */
export function dayAt(count: number, frame: number): DayFrame | null {
  const total = phase(count);
  const sprites = Array.from({ length: count }, (_, i) => i);
  // Each update first counts the frame, so the first shows step 1.
  const f = frame + 1;
  if (f <= total) {
    return {
      alpha: ease(4, 0, 12, f, total) / 16,
      scroll: [ease(4, -128, 0, f, total), ease(4, -96, 0, f, total) + 32],
      sprites: sprites.map((i) => {
        const start = i * STAGGER;
        if (f < start) return null;
        // Affine sprites: from a thin strip twice as tall to the sprite's size.
        if (f < start + GROW) return [ease(0, 2, 256, f - start, GROW) / 256, ease(0, 512, 256, f - start, GROW) / 256];
        return [1, 1];
      }),
    };
  }
  if (f <= total + HOLD) return { alpha: 12 / 16, scroll: [0, 32], sprites: sprites.map(() => [1, 1]) };
  const g = f - total - HOLD;
  if (g > total) return null;
  return {
    alpha: ease(1, 12, 0, g, total) / 16,
    scroll: [ease(1, 0, 128, g, total), ease(1, 0, 96, g, total) + 32],
    sprites: sprites.map((i) => {
      const start = (count - 1 - i) * STAGGER;
      if (g <= start) return [1, 1];
      return g <= start + GROW ? [ease(0, 256, 2, g - start, GROW) / 256, 1] : null;
    }),
  };
}

/** Where one sprite of the banner sits on the 256x192 screen: its index in `DayKit.sprites` and its top left corner. */
export interface DaySpot {
  sprite: number;
  x: number;
  y: number;
}

const LETTER_WIDTH = 32;
const DIGIT_WIDTH = 28;
/** US `DayBanner_Init`: "DAY" (3 sprites, 104 pixels) and the digits on one centred line. */
const US_WORD_SPRITES = 3;
const US_WORD_WIDTH = 104;
const US_TOP = 80;
/** European `DayBanner_Init`: the language's word centred on a line of its own, the digits centred below it. */
const WORD_TOP = 62;
const DIGITS_TOP = 98;

/**
 * The banner's sprites in the order they unfold: the word, then the digits. `word` is
 * `DayKit.word` (absent: the US one-line "DAY"); the digits' sprites follow the word's.
 */
export function daySpots(word: number | undefined, digits: number[]): DaySpot[] {
  const centred = (count: number, width: number) => 128 - ((count * width) >> 1);
  if (word === undefined) {
    const left = 128 - ((digits.length * DIGIT_WIDTH + US_WORD_WIDTH) >> 1);
    return [
      ...Array.from({ length: US_WORD_SPRITES }, (_, i) => ({ sprite: i, x: left + i * LETTER_WIDTH, y: US_TOP })),
      ...digits.map((d, j) => ({ sprite: US_WORD_SPRITES + d, x: left + US_WORD_WIDTH + j * DIGIT_WIDTH, y: US_TOP })),
    ];
  }
  const wordLeft = centred(word, LETTER_WIDTH);
  const digitsLeft = centred(digits.length, DIGIT_WIDTH);
  return [
    ...Array.from({ length: word }, (_, i) => ({ sprite: i, x: wordLeft + i * LETTER_WIDTH, y: WORD_TOP })),
    ...digits.map((d, j) => ({ sprite: word + d, x: digitsLeft + j * DIGIT_WIDTH, y: DIGITS_TOP })),
  ];
}

/** `DayBanner_Init`: the day's digits without leading zeros (the banner shows up to 3). */
export function dayDigits(day: number): number[] {
  return String(Math.max(0, Math.min(999, Math.floor(day))))
    .split('')
    .map(Number);
}
