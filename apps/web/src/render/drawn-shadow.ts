/**
 * The colours a theme paints its standing drawings' shadows with on the ground beside them, one
 * per look of the map (Dual Strike's colour 3 changes with the snow and the landscapes): a
 * renderer that casts real shadows (the HD-2D diorama) leaves those pixels out.
 */
export type DrawnShadows = readonly (readonly [number, number, number])[];

/** A test of a pixel's (r, g, b) against the shadows (none given: never one). */
export function shadowTest(shadows: DrawnShadows | undefined): (r: number, g: number, b: number) => boolean {
  const keys = new Set((shadows ?? []).map(([r, g, b]) => (r << 16) | (g << 8) | b));
  return (r, g, b) => keys.has((r << 16) | (g << 8) | b);
}
