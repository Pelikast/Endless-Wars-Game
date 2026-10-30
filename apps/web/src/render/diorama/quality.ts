/**
 * Quality of the HD-2D diorama, picked once from the screen: a phone gets smaller shadow maps,
 * a cheaper depth of field and fewer particles, so the board keeps its frame rate there.
 */
export interface DioramaQuality {
  /** Side of the sun's shadow map in texels. */
  shadowMap: number;
  /** Post-processing (depth of field, bloom, vignette, colour grade); off draws straight to the screen. */
  post: boolean;
  /** Resolution of the depth of field's blur, as a fraction of the screen's (1/2 or 1/4). */
  blurScale: number;
  /** Fraction of the weather's particles drawn. */
  particles: number;
  /** Highest device pixel ratio the diorama draws at (sharp sprites without paying for a 3x screen). */
  maxPixelRatio: number;
}

const HIGH: DioramaQuality = { shadowMap: 2048, post: true, blurScale: 0.5, particles: 1, maxPixelRatio: 2 };
const LOW: DioramaQuality = { shadowMap: 1024, post: true, blurScale: 0.25, particles: 0.5, maxPixelRatio: 2 };

/** Small screens (a phone either way up) or touch-only devices draw in the lighter quality. */
export function pickQuality(cssWidth: number, cssHeight: number, coarsePointer: boolean): DioramaQuality {
  const small = Math.min(cssWidth, cssHeight) < 600 || Math.max(cssWidth, cssHeight) < 900;
  return small || coarsePointer ? { ...LOW } : { ...HIGH };
}
