/**
 * Pixel-art magnifier for the "HD" graphics: an edge-directed upscaler of the xBR family, written
 * from scratch for Endless Wars from the published description of the idea (Hyllian, "xBR
 * algorithm tutorial", libretro forums, 2011: weigh the colour distances along both diagonals of
 * each 2x2 block to tell which diagonal an edge follows, then paint the corner it cuts with the
 * colour across it, with wider shapes for 2:1 slopes). No code of xBR, xBRZ, ScaleNx/hqNx or any
 * other implementation was read, copied or translated (those are GPL). What is ours: the decision
 * is taken once per 2x2 block from two cross-shaped stencils over the diagonal distance fields,
 * square corners are kept (a corner where both edges run straight is not rounded), and every
 * output pixel is blended by the exact area the edge line cuts out of it, so any scale (2, 3, 4,
 * 6) comes from the same three line shapes.
 *
 * Guarantees: pure and deterministic (integer distances, exact areas); a pixel no edge cuts keeps
 * its colour exactly; blends only mix the two colours on both sides of an edge, in premultiplied
 * alpha (a sprite's outline fades out without a dark or light halo).
 */

export type UpscaleFactor = 2 | 3 | 4 | 6;

/** Colours this close (`distance`) are the same matter: a shading step of the games' palettes is farther. */
const NEAR = 24;
/** Distance between a transparent pixel and a visible one: always an edge. */
const TRANSPARENT_GAP = 768;
/** The edge line's shapes in a corner (bottom-right frame, the others are mirrored). */
const enum Shape {
  None = 0,
  /** 45°: the line through the middles of the pixel's right and bottom sides. */
  Diagonal = 1,
  /** 2:1 slope, mostly horizontal: from the bottom-left corner to the middle of the right side. */
  Shallow = 2,
  /** 1:2 slope, mostly vertical: from the top-right corner to the middle of the bottom side. */
  Steep = 3,
}

/** The half-plane a·u + b·v > c of each shape, in a pixel's unit square (u right, v down). */
const HALF_PLANES: Record<Exclude<Shape, Shape.None>, [number, number, number]> = {
  [Shape.Diagonal]: [1, 1, 1.5],
  [Shape.Shallow]: [1, 2, 2],
  [Shape.Steep]: [2, 1, 2],
};

/** Area of the square [x0, x1] x [y0, y1] where a·u + b·v > c (polygon clipped by the line, shoelace). */
function coveredArea(x0: number, y0: number, x1: number, y1: number, [a, b, c]: [number, number, number]): number {
  const square: [number, number][] = [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
  const side = ([u, v]: [number, number]) => a * u + b * v - c;
  const kept: [number, number][] = [];
  for (let i = 0; i < 4; i++) {
    const p = square[i]!;
    const q = square[(i + 1) % 4]!;
    const sp = side(p);
    const sq = side(q);
    if (sp > 0) kept.push(p);
    if (sp > 0 !== sq > 0) {
      const t = sp / (sp - sq);
      kept.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  let twice = 0;
  for (let i = 0; i < kept.length; i++) {
    const [u0, v0] = kept[i]!;
    const [u1, v1] = kept[(i + 1) % kept.length]!;
    twice += u0 * v1 - u1 * v0;
  }
  return Math.abs(twice) / 2;
}

/** Per factor and shape: how much of each of the n x n output pixels the corner takes (bottom-right frame). */
const masks = new Map<number, Float64Array[]>();

function cornerMasks(n: number): Float64Array[] {
  let m = masks.get(n);
  if (m) return m;
  m = [new Float64Array(n * n)];
  for (const shape of [Shape.Diagonal, Shape.Shallow, Shape.Steep] as const) {
    const mask = new Float64Array(n * n);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) mask[j * n + i] = coveredArea(i / n, j / n, (i + 1) / n, (j + 1) / n, HALF_PLANES[shape]) * n * n;
    }
    m.push(mask);
  }
  masks.set(n, m);
  return m;
}

/** The source pixels with a margin of two on each side (edges repeated), as integer luma, chroma and alpha. */
class Grid {
  readonly stride: number;
  readonly y: Int16Array;
  readonly u: Int16Array;
  readonly v: Int16Array;
  readonly a: Int16Array;
  /** Premultiplied colour (r, g, b, a) of each padded pixel, 0..255. */
  readonly rgba: Float64Array;

  constructor(src: ArrayLike<number>, w: number, h: number) {
    const stride = w + 4;
    const size = stride * (h + 4);
    this.stride = stride;
    this.y = new Int16Array(size);
    this.u = new Int16Array(size);
    this.v = new Int16Array(size);
    this.a = new Int16Array(size);
    this.rgba = new Float64Array(size * 4);
    for (let py = 0; py < h + 4; py++) {
      const sy = Math.min(h - 1, Math.max(0, py - 2));
      for (let px = 0; px < stride; px++) {
        const sx = Math.min(w - 1, Math.max(0, px - 2));
        const s = (sy * w + sx) * 4;
        const r = src[s]!;
        const g = src[s + 1]!;
        const b = src[s + 2]!;
        const a = src[s + 3]!;
        const k = py * stride + px;
        // Integer luma (weights 77/150/29 of 256) and the two colour differences.
        const luma = (r * 77 + g * 150 + b * 29) >> 8;
        this.y[k] = luma;
        this.u[k] = b - luma;
        this.v[k] = r - luma;
        this.a[k] = a;
        this.rgba[k * 4] = (r * a) / 255;
        this.rgba[k * 4 + 1] = (g * a) / 255;
        this.rgba[k * 4 + 2] = (b * a) / 255;
        this.rgba[k * 4 + 3] = a;
      }
    }
  }

  /** Perceived difference of two padded pixels: luma counts twice; transparent pixels are all alike. */
  distance(p: number, q: number): number {
    const ap = this.a[p]!;
    const aq = this.a[q]!;
    if (ap === 0 || aq === 0) return ap === aq ? 0 : TRANSPARENT_GAP;
    return 2 * Math.abs(this.y[p]! - this.y[q]!) + Math.abs(this.u[p]! - this.u[q]!) + Math.abs(this.v[p]! - this.v[q]!) + Math.abs(ap - aq);
  }

  near(p: number, q: number): boolean {
    return this.distance(p, q) < NEAR;
  }
}

/**
 * The corner of pixel `e` toward (sx, sy) when an edge cuts it: returns the line's shape (None when
 * nothing is cut) and puts the colour across the edge (a padded index) in `across[slot]`. `e`'s
 * neighbours are named as if the corner were the bottom-right one: f beside it, h below, b above,
 * d on the other side, c above f, g beside h.
 */
function cornerCut(grid: Grid, e: number, sx: number, sy: number, across: Int32Array, slot: number): Shape {
  const row = grid.stride * sy;
  const f = e + sx;
  const h = e + row;
  if (grid.near(e, f) || grid.near(e, h)) return Shape.None;
  const b = e - row;
  const d = e - sx;
  const c = f - row;
  const g = h - sx;
  const shallow = grid.near(g, h) && grid.near(d, e);
  const steep = grid.near(c, f) && grid.near(b, e);
  // Both edges run straight past the corner: a real right angle (a window, a wall), kept square.
  if (shallow && steep) return Shape.None;
  across[slot] = grid.distance(e, f) <= grid.distance(e, h) ? f : h;
  return shallow ? Shape.Shallow : steep ? Shape.Steep : Shape.Diagonal;
}

/**
 * Which diagonal of each 2x2 block an edge follows: for the block whose top-left pixel is padded
 * index k, 1 when the edge runs along the anti-diagonal (top-right to bottom-left: the main
 * diagonal's pixels have their facing corners cut), -1 along the main diagonal, 0 for none. Each
 * diagonal's continuity is its distance in the block (weight 4) plus the four parallel pairs
 * around it; the edge follows the clearly more continuous one.
 */
function blockEdges(grid: Grid, w: number, h: number): Int8Array {
  const s = grid.stride;
  const size = s * (h + 4);
  // Distances along the main diagonal (k to k + s + 1) and the anti-diagonal (k + 1 to k + s).
  const main = new Int32Array(size);
  const anti = new Int32Array(size);
  for (let py = 0; py < h + 3; py++) {
    for (let px = 0; px < w + 3; px++) {
      const k = py * s + px;
      main[k] = grid.distance(k, k + s + 1);
      anti[k] = grid.distance(k + 1, k + s);
    }
  }
  const edges = new Int8Array(size);
  // Blocks touching the image: top-left pixels from (-1, -1) to (w - 1, h - 1), i.e. padded 1..w+1.
  for (let py = 1; py <= h + 1; py++) {
    for (let px = 1; px <= w + 1; px++) {
      const k = py * s + px;
      const along = (field: Int32Array) => 4 * field[k]! + field[k - s]! + field[k + s]! + field[k - 1]! + field[k + 1]!;
      const m = along(main);
      const a = along(anti);
      edges[k] = a < m ? 1 : m < a ? -1 : 0;
    }
  }
  return edges;
}

/** How many pixels around a pixel the decisions read: a picture given with this much of its surroundings joins them seamlessly. */
export const UPSCALE_REACH = 2;

/**
 * The picture `src` (RGBA, w x h) magnified `n` times. Pixels with no edge across a corner are
 * plain n x n squares of their colour; cut corners take the colour across the edge on the area
 * the line leaves to it. With `inset`, `src` holds that many pixels of the picture's
 * surroundings on each side (a map tile with the edges of its neighbours): they guide the edges
 * and only the picture inside is magnified.
 */
export function upscale(src: ArrayLike<number>, w: number, h: number, n: UpscaleFactor, inset = 0): Uint8ClampedArray {
  const grid = new Grid(src, w, h);
  const edges = blockEdges(grid, w, h);
  const shapes = cornerMasks(n);
  const s = grid.stride;
  const ow = (w - 2 * inset) * n;
  const out = new Uint8ClampedArray(ow * (h - 2 * inset) * n * 4);
  const px = new Float64Array(4);
  // Corners in a fixed order (top-left, top-right, bottom-left, bottom-right).
  const cornerX = [-1, 1, -1, 1];
  const cornerY = [-1, -1, 1, 1];
  const shape = new Int8Array(4);
  const across = new Int32Array(4);
  for (let y = inset; y < h - inset; y++) {
    for (let x = inset; x < w - inset; x++) {
      const e = (y + 2) * s + x + 2;
      let any = false;
      for (let ci = 0; ci < 4; ci++) {
        const sx = cornerX[ci]!;
        const sy = cornerY[ci]!;
        // The block on that corner, and whether e lies on its main diagonal there.
        const edge = edges[e + (sx < 0 ? -1 : 0) + (sy < 0 ? -s : 0)]!;
        const cut = sx === sy ? edge === 1 : edge === -1;
        shape[ci] = cut ? cornerCut(grid, e, sx, sy, across, ci) : Shape.None;
        any ||= shape[ci] !== Shape.None;
      }
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          for (let c = 0; c < 4; c++) px[c] = grid.rgba[e * 4 + c]!;
          for (let ci = 0; any && ci < 4; ci++) {
            if (shape[ci] === Shape.None) continue;
            // The masks are drawn for the bottom-right corner: mirror the pixel's place for the others.
            const mi = cornerX[ci]! > 0 ? i : n - 1 - i;
            const mj = cornerY[ci]! > 0 ? j : n - 1 - j;
            const t = shapes[shape[ci]!]![mj * n + mi]!;
            if (t <= 0) continue;
            const from = across[ci]! * 4;
            for (let c = 0; c < 4; c++) px[c] = px[c]! + (grid.rgba[from + c]! - px[c]!) * t;
          }
          const o = (((y - inset) * n + j) * ow + (x - inset) * n + i) * 4;
          const a = px[3]!;
          // Back to straight alpha: a plain pixel gets its own whole colour back.
          out[o] = a > 0 ? Math.round((px[0]! * 255) / a) : 0;
          out[o + 1] = a > 0 ? Math.round((px[1]! * 255) / a) : 0;
          out[o + 2] = a > 0 ? Math.round((px[2]! * 255) / a) : 0;
          out[o + 3] = Math.round(a);
        }
      }
    }
  }
  return out;
}
