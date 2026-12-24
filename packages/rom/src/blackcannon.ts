/**
 * The Black Cannon facing left and right: the games draw it down and up only, so the two sides are
 * composed at read time from those two drawings of the player's own ROM. No pixel is ours: the dome is
 * theirs, and the barrel of the drawing facing down is laid on its side.
 */

/** A drawing as colour indices, `size` pixels square, row after row. */
type Grid = Uint8Array;

export interface SideCannons {
  left: Uint8Array;
  right: Uint8Array;
}

/**
 * Where the barrel stands in the drawing facing down, from the middle of its square: Dual Strike's
 * 64x64 object is AW2's 48x48 one with 8 more columns on each side, at the same height.
 */
const BARREL = { x: -5, y: 10, width: 10, height: 20 };
/** Where the barrel lies on the side facing left: its muzzle just past the dome's edge, on the dome's upper half. */
const SIDE = { x: -21, y: 13 };
/** The dome's left edge, from the middle of the square; the barrel's part past it lies on the frame and the ground. */
const DOME_EDGE = -17;
/** The colour the games outline their cannons with, in both games' structure palettes. */
const OUTLINE = 4;

/** How far past the muzzle the flash's middle stands, and how far above the flash's own origin that middle is. */
const FLASH = { clear: 7, rise: 10 };

/**
 * Where the muzzle flash starts on the two sides, in pixels from the cannon's top-left tile (the
 * three tiles of AW2's square). The game's point, the bottom middle (`CannonShot_GetMuzzleOffset`),
 * is for the barrels it draws, facing down and up: its flashes to the sides are the one facing down.
 */
export const SIDE_FLASH_OFFSET: Record<'left' | 'right', [number, number]> = (() => {
  const [x, y] = [48 / 2 + SIDE.x - FLASH.clear, SIDE.y + BARREL.width / 2 + FLASH.rise];
  return { left: [x, y], right: [48 - x, y] };
})();

/** The pixel `x`, `y` of 4bpp tiles laid in rows of `size / 8`: its byte and its nibble's shift. */
const place = (size: number, x: number, y: number): [number, number] => [((y >> 3) * (size >> 3) + (x >> 3)) * 32 + (y & 7) * 4 + ((x & 7) >> 1), (x & 1) * 4];

function decode(tiles: Uint8Array, size: number): Grid {
  const grid = new Uint8Array(size * size);
  for (let i = 0; i < grid.length; i++) {
    const [at, shift] = place(size, i % size, Math.floor(i / size));
    grid[i] = ((tiles[at] ?? 0) >> shift) & 15;
  }
  return grid;
}

function encode(grid: Grid, size: number): Uint8Array {
  const tiles = new Uint8Array((size * size) / 2);
  grid.forEach((colour, i) => {
    const [at, shift] = place(size, i % size, Math.floor(i / size));
    tiles[at] = (tiles[at] ?? 0) | (colour << shift);
  });
  return tiles;
}

/**
 * The barrel's pixels in the drawing facing down, row by row: in each row, from the first to the last
 * pixel that differs from the drawing facing up (its inside has the dome's own colour). Null when the
 * two drawings do not differ there as the games' do (a hack).
 */
function barrelSpans(down: Grid, up: Grid, size: number): [number, number][] | null {
  const left = size / 2 + BARREL.x;
  const spans: [number, number][] = [];
  for (let j = 0; j < BARREL.height; j++) {
    const row = (BARREL.y + j) * size + left;
    const differing = [...Array(BARREL.width).keys()].filter((i) => down[row + i] !== up[row + i]);
    const [first, last] = [differing[0], differing.at(-1)];
    if (first === undefined || last === undefined || last - first < BARREL.width / 2) return null;
    spans.push([first, last]);
  }
  return spans;
}

/** The barrel on its side, facing left: its colours by place in the square. */
function laidBarrel(down: Grid, spans: [number, number][], size: number): Map<number, number> {
  const barrel = new Map<number, number>();
  spans.forEach(([first, last], j) => {
    for (let i = first; i <= last; i++) {
      // A quarter turn clockwise: the muzzle points left and the barrel's lit side stays on top.
      const x = size / 2 + SIDE.x + BARREL.height - 1 - j;
      barrel.set((SIDE.y + i) * size + x, down[(BARREL.y + j) * size + size / 2 + BARREL.x + i] ?? 0);
    }
  });
  return barrel;
}

/**
 * The drawings facing left and right, as the tiles of a `size` pixel square (48 in AW2, 64 in Dual
 * Strike), from those facing down and up; null when they are not the games'.
 */
export function composeSideCannons(downTiles: Uint8Array, upTiles: Uint8Array, size: number): SideCannons | null {
  const [down, up] = [decode(downTiles, size), decode(upTiles, size)];
  const spans = barrelSpans(down, up, size);
  if (!spans) return null;
  // The bare dome: the drawing facing down has no muzzle tip over the top, the one facing up no barrel in front.
  const dome = up.slice();
  dome.set(down.subarray(0, BARREL.y * size));
  const barrel = laidBarrel(down, spans, size);
  const [left, right] = [dome.slice(), dome.slice()];
  barrel.forEach((colour, at) => {
    const [x, y] = [at % size, Math.floor(at / size)];
    // Past the dome its edge was only the dome's shading: outlined, so the muzzle stands out.
    const edge = x < size / 2 + DOME_EDGE && [at - 1, at + 1, at - size, at + size].some((next) => !barrel.has(next));
    left[at] = edge ? OUTLINE : colour;
    // The other side is the barrel's reflection, not the drawing's: the light stays top left on the dome.
    right[y * size + size - 1 - x] = edge ? OUTLINE : colour;
  });
  return { left: encode(left, size), right: encode(right, size) };
}
