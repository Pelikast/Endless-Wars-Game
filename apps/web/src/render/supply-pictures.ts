import type { Supply } from '../game/supply-marks.js';

/**
 * The low supplies' marks, our own drawings (nothing from the games), 7x7 like the corner badges:
 * a drop of fuel, a shell. Both boards show these very pixels.
 */
export const SUPPLY_ROWS: Record<Supply, string[]> = {
  fuel: ['.kkkkk.', 'kkkakkk', 'kkaaakk', 'kaaawak', 'kaaaaak', 'kkaaakk', '.kkkkk.'],
  ammo: ['.kkkkk.', 'kkkwkkk', 'kkwwwkk', 'kkwwwkk', 'kkkkkkk', 'kkaaakk', '.kkkkk.'],
};
/** Side of a supply mark (pixels). */
export const SUPPLY_SIZE = 7;
/** The marks' colours: ink, white, the amber of a warning light. */
export const SUPPLY_COLOURS: Record<string, string> = { k: '#181830', w: '#f8f8f8', a: '#f8b020' };

/**
 * The frame the marks blink by (60 a second), read off the page's clock so that every unit, on
 * either board, blinks in step.
 */
export const supplyFrame = (): number => performance.now() * 0.06;
