/** Pictures of the battle screen built from the ROM's 15-bit colours and 4-bit tiles. */

/** Army colours behind the CO faces, by `ARMY_ORDER` index. */
export const ARMY_COLOURS = ['#e8603c', '#3c78e8', '#48b048', '#e8c830', '#8a5aa8'];

/** Writes a 15-bit BGR colour, opaque, at byte offset `o` of RGBA pixels (x 8.226; the array clamps and rounds). */
export function putRgb(d: Uint8ClampedArray, o: number, c: number): void {
  d[o] = (c & 31) * 8.226;
  d[o + 1] = ((c >> 5) & 31) * 8.226;
  d[o + 2] = ((c >> 10) & 31) * 8.226;
  d[o + 3] = 255;
}

/** A colour halfway to white, as the game makes its flash palettes. */
export function brighten(p: Uint16Array): Uint16Array {
  return p.map((c) => (((((c >> 10) & 31) + 31) >> 1) << 10) | (((((c >> 5) & 31) + 31) >> 1) << 5) | (((c & 31) + 31) >> 1));
}

/** 4-bit 8x8 tiles in rows of `cols` tiles, colour 0 clear, as a canvas (mirrored if asked). */
export function tilePicture(tiles: Uint8Array, cols: number, rows: number, palette: Uint16Array, mirror = false): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = cols * 8;
  c.height = rows * 8;
  const img = new ImageData(c.width, c.height);
  for (let t = 0; t < cols * rows; t++) {
    for (let p = 0; p < 64; p++) {
      const v = ((tiles[t * 32 + (p >> 1)] ?? 0) >> ((p & 1) * 4)) & 15;
      if (!v) continue;
      const x = (t % cols) * 8 + (p & 7);
      putRgb(img.data, ((Math.floor(t / cols) * 8 + (p >> 3)) * c.width + (mirror ? c.width - 1 - x : x)) * 4, palette[v] ?? 0);
    }
  }
  c.getContext('2d')!.putImageData(img, 0, 0);
  return c;
}

/** The army's colour inside a face's round frame: each row filled from the screen's edge to the frame. */
export function faceBack(face: HTMLCanvasElement, colour: string, mirror: boolean): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = face.width;
  c.height = face.height;
  const px = face.getContext('2d')!.getImageData(0, 0, face.width, face.height).data;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = colour;
  for (let y = 0; y < c.height; y++) {
    let edge = -1;
    for (let x = 0; x < c.width; x++) if (px[(y * c.width + (mirror ? c.width - 1 - x : x)) * 4 + 3]) edge = x;
    if (edge >= 0) ctx.fillRect(mirror ? c.width - 1 - edge : 0, y, edge + 1, 1);
  }
  return c;
}
