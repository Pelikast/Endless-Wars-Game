import type { Weather } from '@awm/engine';
import type { SpeedRow } from './field.js';

/**
 * Our own weather for a player without Dual Strike: a rain streak and drop, snow flakes, a
 * puff of sand, in rows of characters (one per pixel), and speeds of our own in 1/256 pixel a frame.
 */
export const DRAWN_COLOURS: Record<string, string> = { w: '#f8f8f8', c: '#f8f8d0', y: '#f8f068', d: '#e0c850' };

export const DRAWN_PICTURES: Record<Exclude<Weather, 'clear'>, readonly (readonly string[])[]> = {
  rain: [
    ['c.', 'c.', '.c', '.c'],
    ['c...', 'c...', '.c..', '.c..', '.c..', '..c.', '..c.', '...c'],
    ['.c..', '.c..', '..c.', '..c.', '..c.', '...c', '...c', '...c'],
  ],
  snow: [
    ['.ww.', 'wwww', 'wwww', '.ww.'],
    ['.w.', 'www', '.w.'],
    ['ww', 'ww'],
  ],
  sandstorm: [['y.......d.......', '....d......y....', '.y......y.......', '......y......d..', 'd...........y...', '...y....d.......', '.........y....y.', '..d.........d...']],
};

/** Base speeds (x, y, picture) of our particles, scaled by the weather like the game's table. */
export const DRAWN_SPEEDS: readonly SpeedRow[] = [
  [192, 224, 0],
  [192, 272, 0],
  [240, 320, 1],
  [240, 368, 1],
  [240, 416, 2],
  [224, 512, 2],
  [256, 448, 1],
  [208, 288, 0],
];
