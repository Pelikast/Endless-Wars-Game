/** The 4bpp tiles and BGR555 colours every map drawing is made of. */

/** 8-bit channels of a BGR555 colour, as the GBA screen shows it. */
export function rgb555(c: number): [number, number, number] {
  const r = c & 31;
  const g = (c >> 5) & 31;
  const b = (c >> 10) & 31;
  return [(r << 3) | (r >> 2), (g << 3) | (g >> 2), (b << 3) | (b >> 2)];
}

/** Puts one 4bpp tile into a 16x16 RGBA buffer at (ox, oy). Colour 0 stays transparent when `clear`. */
export function putTile(out: Uint8ClampedArray, tiles: Uint8Array, tile: number, pal: ArrayLike<number>, palBase: number, ox: number, oy: number, hf: boolean, vf: boolean, clear: boolean, width = 16): void {
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const sx = hf ? 7 - x : x;
      const sy = vf ? 7 - y : y;
      const b = tiles[tile * 32 + sy * 4 + (sx >> 1)] ?? 0;
      const v = sx & 1 ? b >> 4 : b & 15;
      const o = ((oy + y) * width + ox + x) * 4;
      if (v === 0 && clear) {
        out[o + 3] = 0;
        continue;
      }
      const [r, g, bl] = rgb555(pal[palBase + v] ?? 0);
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = bl;
      out[o + 3] = 255;
    }
  }
}

/** Puts a tilemap entry (tile, flips, palette) as the map's blocks hold them into an RGBA buffer at (ox, oy). */
export function putEntry(out: Uint8ClampedArray, tiles: Uint8Array, entry: number, pal: ArrayLike<number>, ox: number, oy: number, width = 16): void {
  putTile(out, tiles, entry & 0x3ff, pal, (entry >> 12) * 16, ox, oy, !!(entry & 0x400), !!(entry & 0x800), false, width);
}
