import { METEOR_FRAMES, METEOR_HEIGHT, METEOR_SCREEN, METEOR_SHAKE_STEPS, METEOR_SIZE_STEP, METEOR_START_SIZE } from '@awm/rom';

/**
 * How the strikes of the powers move, frame by frame (no drawing here): Dual Strike's bolt
 * (sturmds `gExMachinaBoltScript`) and AW1/AW2's meteor (AW2 `sub_0806A6F0`, `sub_0806A7B4`).
 */

/** `ExMachinaBolt_FadeIn`: the bolt blends in over 5 frames, the script waits 20, then `BlendFadeOut_Update` takes 80. */
export const BOLT_FADE_IN = 5;
export const BOLT_HOLD = 20;
export const BOLT_FADE_OUT = 80;
/** The bolt's script before it strikes: a flash, 6 frames, a flash, 30 frames (sounds 0xE4 then 0xE5). */
export const BOLT_SECOND_FLASH = 6;
export const BOLT_STRIKE = BOLT_SECOND_FLASH + 30;
/** Frames the meteor stays on its tile after landing, while the map shakes (each shake offset is held two frames). */
export const METEOR_STAY = METEOR_SHAKE_STEPS * 2;
/** Game pixels in a map tile. */
const TILE = 16;

/** The bolt's opacity on each frame from its strike: blended in, held, blended out (EVA eased 0 -> 16 -> 0). */
export function boltFade(): number[] {
  const fadeIn = Array.from({ length: BOLT_FADE_IN }, (_, i) => (i + 1) / BOLT_FADE_IN);
  const fadeOut = Array.from({ length: BOLT_FADE_OUT }, (_, i) => 1 - (i + 1) / BOLT_FADE_OUT);
  return [...fadeIn, ...Array<number>(BOLT_HOLD).fill(1), ...fadeOut];
}

/**
 * Where the meteor's centre is from its tile's bottom centre, and its size, on each frame of
 * its flight: from `dx` pixels across and `METEOR_HEIGHT` up to the tile's centre (8 pixels up)
 * in `METEOR_FRAMES` even steps, the affine size shrinking by `METEOR_SIZE_STEP` from twice
 * the natural size; each step is taken before the frame is drawn.
 */
export function meteorFlight(dx: number): { offsets: [number, number][]; zoom: number[] } {
  const offsets: [number, number][] = [];
  const zoom: number[] = [];
  for (let i = 1; i <= METEOR_FRAMES; i++) {
    const left = 1 - i / METEOR_FRAMES;
    offsets.push([Math.round(dx * left), Math.round(-METEOR_HEIGHT * left) - TILE / 2]);
    zoom.push((METEOR_START_SIZE - METEOR_SIZE_STEP * i) / 0x100);
  }
  return { offsets, zoom };
}

/**
 * Pixels across the meteor starts from its tile: the game starts it at x = 240 - x on its
 * 240-pixel screen, the mirror of the tile about the screen's middle; a wider view mirrors the
 * tile about its own middle, no further than the game's screen allows. `fromMiddle`: game
 * pixels from the view's middle to the tile's centre.
 */
export function meteorStartX(fromMiddle: number): number {
  const most = METEOR_SCREEN - TILE;
  return Math.max(-most, Math.min(most, -2 * fromMiddle));
}
