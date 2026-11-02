/**
 * How a unit stands on a mountain, pure: up on its summit, as units stand on the heights in HD-2D
 * tactics games, the mountain around and under it. A unit's panel faces the camera and covers its
 * whole tile: standing at the foot of the mountain it hid all of it seen from above, and seen from
 * the side it stood at the bottom of a slope taller than itself. On the summit its panel rises
 * from the middle of the tile, the mountain's near slope shows under it, and it reads as on the
 * mountain. It climbs and comes down smoothly as it walks onto a mountain or off it.
 */

/** How far in front of the middle of its tile, towards the camera, a unit on a summit stands (tiles). */
export const SUMMIT_AHEAD = 0;

/**
 * How far up a mountain (0: off it, 1: on its summit) a unit whose picture's middle is at
 * (`cx`, `cz`) tiles stands, and the summit's height, into `out`; `summitAt` gives the top of
 * the mountain of a tile, or null where none stands. Between the middle of a mountain's tile and
 * the middle of a tile next to it, the unit is part of the way up: a walk onto the mountain climbs.
 */
export function perch(cx: number, cz: number, summitAt: (x: number, y: number) => number | null, out: [number, number]): [number, number] {
  out[0] = 0;
  out[1] = 0;
  const tx = Math.floor(cx);
  const ty = Math.floor(cz);
  for (let y = ty - 1; y <= ty + 1; y++) {
    for (let x = tx - 1; x <= tx + 1; x++) {
      const top = summitAt(x, y);
      if (top === null) continue;
      const up = 1 - Math.max(Math.abs(cx - x - 0.5), Math.abs(cz - y - 0.5));
      if (up > out[0]) {
        out[0] = up;
        out[1] = top;
      }
    }
  }
  return out;
}
