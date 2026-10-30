/**
 * Switches of the HD effects, one per effect, to compare the board with and without it (the
 * drawings stay enlarged with all of them off). The battle screen follows the same switches.
 */
export const HD_EFFECTS = {
  /** Soft shadows under units and buildings (`shadows.ts`). */
  shadows: true,
  /** The weather's ambient light (`light.ts`). */
  light: true,
  /** Glow around explosions, shots and powers (`bloom.ts`). */
  bloom: true,
  /** Darkened edges of the view (`vignette.ts`). */
  vignette: true,
  /** Blur toward the top and bottom of the view (`tilt-shift.ts`). */
  tiltShift: true,
  /** The battle screen's background scrolling in depth (`render/battle/parallax.ts`). */
  parallax: true,
} as const;
