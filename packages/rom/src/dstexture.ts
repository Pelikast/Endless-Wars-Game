/** Dual Strike's map textures: linear 4bpp pictures, cut here into the 8x8 tiles the kits keep. */

/** Cuts a linear 4bpp texture (`width` pixels wide) into 8x8 tiles, row by row. */
export function textureTiles(px: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array((width * height) / 2);
  const cols = width / 8;
  let o = 0;
  for (let ty = 0; ty < height / 8; ty++) {
    for (let tx = 0; tx < cols; tx++) {
      for (let r = 0; r < 8; r++) {
        const at = ((ty * 8 + r) * width + tx * 8) / 2;
        out.set(px.subarray(at, at + 4), o);
        o += 4;
      }
    }
  }
  return out;
}

/** Cuts every `w`x`h` image of a texture file into tiles. */
export function textureImages(px: Uint8Array, w: number, h: number): Uint8Array {
  const size = (w * h) / 2;
  const n = Math.floor(px.length / size);
  const out = new Uint8Array(n * size);
  for (let i = 0; i < n; i++) out.set(textureTiles(px.subarray(i * size, (i + 1) * size), w, h), i * size);
  return out;
}
