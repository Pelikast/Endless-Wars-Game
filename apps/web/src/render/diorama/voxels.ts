/**
 * The scenery's drawings as volumes of pixels, pure: each opaque pixel of a mountain, wood or
 * building drawing becomes small boxes of its colour, so the diorama's relief is made of the
 * games' own pixels.
 *
 * Method (inverse of the games' 3/4 view): the games draw their scenery in an oblique view where
 * one pixel up the drawing is either one pixel up the object or one pixel further back. Reading a
 * drawing back into a volume therefore needs one assumption per kind about its shape; with it,
 * every pixel finds exactly one place on the volume's front-and-top surface, and seen in the
 * games' view the volume shows the drawing pixel for pixel:
 * - a building is a box: one depth for the whole drawing, chosen so its facade stands `FACADE`
 *   pixels tall; each column's lower pixels are its facade, the rest its roof (a taller column, an
 *   antenna or a tower, stands taller);
 * - a mountain or a wood is a cone (`ridge`): every column rises from its foot to a peak in the
 *   middle of the tile, all with the slope of the highest one, so lower columns stand on narrower
 *   feet and the whole is round; the pixels below a column's foot lie on the ground; the far slope
 *   mirrors the near one (the drawing does not show it).
 * A voxel's faces take the pixel they cover in that view: a front, side or back face the pixel at
 * (its depth + its height), a top face the one just above.
 */

export type VoxelKind = 'mountain' | 'wood' | 'building';

/** Pixels of the games' drawings per tile. */
const PX = 16;
/** A building's facade, in pixels (half a tile): the rest of its drawing is its roof. */
const FACADE = 8;
/** A box's least depth, in pixels. */
const MIN_DEPTH = 2;
/** How far the volumes reach below their base (tiles), so a sloping ground never shows under them. */
export const SKIRT = 0.12;

/**
 * Height of a voxel per kind (tiles; a pixel is 1/16 of a tile wide): Dual Strike's mountains
 * peak about 11 pixels above their foot, raised to about 1.4 tiles (steep, pointed peaks); its
 * woods (about 9 to 11) to about 0.8 tile, trees standing up; buildings a little over cubic, their
 * facade a little over half a tile.
 */
const RISE: Record<VoxelKind, number> = { mountain: 2 / PX, wood: 1.25 / PX, building: 1.15 / PX };

/** A volume ready for the GPU, in tiles: x east from the drawing's left, y up, z south (0: the drawing's bottom edge, the volume lies at z < 0). */
export interface VoxelMesh {
  positions: Float32Array;
  normals: Float32Array;
  /** Linear RGB, one per vertex (flat per face). */
  colors: Float32Array;
  indices: Uint32Array;
  /** Footprint in pixels: `width` across, `depth` back from the front edge. */
  width: number;
  depth: number;
  /** Per footprint column (x + z * width, z going back), the top of the volume (tiles; 0: nothing). */
  tops: Float32Array;
  /** Highest top (tiles). */
  height: number;
}

/**
 * The tile (x, y) a standing drawing belongs to, from its west and south edges (tiles): the one its
 * bottom-left pixel stands on. The edges lie on tile lines, up to the float error of a zoom that is
 * not a whole number (64 / 3 pixels per tile on a phone): `Math.ceil` alone put a drawing whose
 * edge came out a hair past its line on the tile below, wrong for its kind and its unit.
 */
export function drawingTile(left: number, front: number): [number, number] {
  return [Math.floor(left + 0.01), Math.ceil(front - 0.01) - 1];
}

/** One column of the drawing as voxels: per depth z (pixels back from the front), voxels [base, top) and the depth its colours come from. */
interface Column {
  base: Int16Array;
  top: Int16Array;
  source: Int16Array;
}

/** The colour of the drawing at (x, u) (u: pixels up from its bottom), 0 when none; holes take the nearest pixel below, else above. */
type Pixels = (x: number, u: number) => number;

/** A drawing read back into columns of voxels, ready to be meshed whole or by ranges of its columns. */
interface Reading {
  spans: readonly ([number, number] | null)[];
  columns: Column[];
  colour: Pixels;
  depth: number;
  rise: number;
  shade: Shade | null;
}

/**
 * The volume of a `w` x `h` RGBA drawing of `kind`, standing on its bottom edge. `skip`: a colour
 * left out (the drawing's painted shadow, where the diorama casts a real one).
 */
export function voxelize(rgba: Uint8ClampedArray, w: number, h: number, kind: VoxelKind, skip?: readonly [number, number, number]): VoxelMesh {
  return mesh(read(rgba, w, h, kind, skip), 0, w);
}

/**
 * A wood's drawing as its two trees, the volume of each (in the drawing's place: side by side they
 * are exactly `voxelize`'s volume), split at the lowest column between the two crowns; null when
 * the drawing shows no such gap (a single crown). A unit standing in the wood parts them.
 */
export function voxelizeTrees(rgba: Uint8ClampedArray, w: number, h: number, skip?: readonly [number, number, number]): [VoxelMesh, VoxelMesh] | null {
  const reading = read(rgba, w, h, 'wood', skip);
  const cut = valley(reading.spans);
  return cut < 0 ? null : [mesh(reading, 0, cut), mesh(reading, cut, w)];
}

/** How many pixels a crown must stand above the gap between two for them to be two trees. */
const CROWN = 2;

/** The lowest column in the middle half of a drawing whose crowns on both sides stand higher, or -1. */
function valley(spans: readonly ([number, number] | null)[]): number {
  const top = (x: number) => spans[x]?.[1] ?? -1;
  const w = spans.length;
  let best = -1;
  for (let x = Math.ceil(w / 4); x <= Math.floor((3 * w) / 4); x++) {
    // The lowest, and of equal ones the nearest the middle.
    if (best < 0 || top(x) < top(best) || (top(x) === top(best) && Math.abs(2 * x - w) < Math.abs(2 * best - w))) best = x;
  }
  if (best < 0) return -1;
  let left = -1;
  let right = -1;
  for (let x = 0; x < best; x++) left = Math.max(left, top(x));
  for (let x = best + 1; x < w; x++) right = Math.max(right, top(x));
  return Math.min(left, right) - top(best) >= CROWN ? best : -1;
}

/** Reads a drawing of `kind` back into columns of voxels (see the method above), its colours and its light. */
function read(rgba: Uint8ClampedArray, w: number, h: number, kind: VoxelKind, skip?: readonly [number, number, number]): Reading {
  const depth = Math.max(PX, w);
  const at = (x: number, u: number): number => {
    const o = ((h - 1 - u) * w + x) * 4;
    if (u < 0 || u >= h || rgba[o + 3]! < 128) return 0;
    const rgb = (rgba[o]! << 16) | (rgba[o + 1]! << 8) | rgba[o + 2]!;
    return skip && rgb === ((skip[0] << 16) | (skip[1] << 8) | skip[2]) ? 0 : rgb + 1;
  };
  const spans: ([number, number] | null)[] = [];
  for (let x = 0; x < w; x++) {
    let lo = -1;
    let hi = -1;
    for (let u = 0; u < h; u++) {
      if (!at(x, u)) continue;
      if (lo < 0) lo = u;
      hi = u;
    }
    spans.push(lo < 0 ? null : [lo, hi]);
  }
  const colour: Pixels = (x, u) => {
    const span = spans[x];
    if (!span) return 0;
    const c = Math.min(span[1], Math.max(span[0], u));
    for (let d = 0; d <= h; d++) {
      const below = at(x, c - d);
      if (below) return below;
      const above = at(x, c + d);
      if (above) return above;
    }
    return 0;
  };
  const columns = kind === 'building' ? boxColumns(spans, depth) : ridgeColumns(spans, depth);
  const rise = RISE[kind];
  return { spans, columns, colour, depth, rise, shade: kind === 'building' ? null : slopeNormals(columns, w, depth, rise) };
}

function emptyColumn(depth: number): Column {
  return { base: new Int16Array(depth), top: new Int16Array(depth), source: Int16Array.from({ length: depth }, (_, z) => z) };
}

/** A box: one depth for the whole drawing, its facade `FACADE` pixels tall where the drawing is of a usual height. */
function boxColumns(spans: readonly ([number, number] | null)[], depth: number): Column[] {
  const lengths = spans.flatMap((s) => (s ? [s[1] - s[0] + 1] : [])).sort((a, b) => a - b);
  const median = lengths[lengths.length >> 1] ?? 0;
  const front = Math.min(...spans.flatMap((s) => (s ? [s[0]] : [depth])));
  const roof = Math.max(MIN_DEPTH, Math.min(median - FACADE, depth - front));
  return spans.map((s) => {
    const c = emptyColumn(depth);
    if (!s) return c;
    const length = s[1] - s[0] + 1;
    let d = Math.min(roof, depth - s[0]);
    let tall = length - d;
    if (tall < 1) {
      tall = 1;
      d = Math.max(1, length - 1);
    }
    for (let z = s[0]; z < s[0] + d && z < depth; z++) c.top[z] = tall;
    return c;
  });
}

/** A cone: each column a ridge peaking in the middle of the tile, all with the slope of the highest. */
function ridgeColumns(spans: readonly ([number, number] | null)[], depth: number): Column[] {
  const peak = depth >> 1;
  let slope = 0;
  for (const s of spans) if (s && s[1] - peak >= 1) slope = Math.max(slope, (s[1] - peak) / Math.max(1, peak - s[0]));
  return spans.map((s) => {
    const c = emptyColumn(depth);
    if (!s) return c;
    const [lo, hi] = s;
    const rise = hi - peak;
    if (lo >= peak) {
      // Only high pixels (a tree's crown above a gap): a stub standing on the peak's line.
      c.base[peak] = lo - peak;
      c.top[peak] = hi - peak;
      return c;
    }
    if (rise < 1) {
      // A low column: its pixels lie on the ground.
      for (let z = lo; z < Math.max(lo + 1, hi); z++) c.top[z] = 1;
      return c;
    }
    const foot = Math.max(lo, Math.round(peak - rise / slope));
    for (let z = lo; z < foot; z++) c.top[z] = 1;
    for (let z = foot; z <= peak; z++) c.top[z] = Math.max(1, Math.round((rise * (z - foot + 1)) / (peak - foot + 1)));
    for (let z = peak + 1; z <= 2 * peak - lo && z < depth; z++) {
      const mirror = 2 * peak - z;
      c.top[z] = c.top[mirror]!;
      c.source[z] = mirror;
    }
    return c;
  });
}

/**
 * Directions of the faces in grid steps (x east, y up, z back), and their normals in tiles (z back
 * is north: -z). Every side has its faces: the camera goes all the way round. The sun, from the
 * north-west, has its shadows cast by the faces turned away from it (three.js draws a solid's
 * back faces into the shadow map).
 */
const FACES = [
  { step: [0, 0, -1], normal: [0, 0, 1], top: false },
  { step: [1, 0, 0], normal: [1, 0, 0], top: false },
  { step: [-1, 0, 0], normal: [-1, 0, 0], top: false },
  { step: [0, 1, 0], normal: [0, 1, 0], top: true },
  { step: [0, -1, 0], normal: [0, -1, 0], top: false },
  { step: [0, 0, 1], normal: [0, 0, -1], top: false },
] as const;

/** The light's normal of a voxel's faces in column (x, z), when it is not the face's own: one of a few, so faces still merge. */
type Shade = (x: number, z: number) => readonly [number, number, number];

/** Steps the slopes are rounded to (height per tile across), and the steepest kept. */
const SLOPE_STEP = 0.75;
const SLOPE_MAX = 3;
/**
 * How much of its slope tilts a face's light: little, as the drawings already carry their own
 * shading (lit from the top left) and must keep the bright colours the standing sprites show.
 */
const SLOPE_LIGHT = 0.3;

/**
 * A mountain's or a wood's light follows its slope, not its steps: each column's faces are lit
 * with the normal of its softened heights, rounded to a few slopes and mostly upright (the light
 * of a standing sprite, a flat tile in the sun showing the drawing's own colours), tilted a little
 * towards the slope. The light stays flat on every face, a step's top and front are lit alike, so
 * the drawing's pixels keep their colours rather than turning to stripes or mud.
 */
function slopeNormals(columns: readonly Column[], w: number, depth: number, rise: number): Shade {
  let heights = new Float32Array(w * depth);
  columns.forEach((c, x) => c.top.forEach((t, z) => (heights[z * w + x] = t * rise)));
  for (let pass = 0; pass < 2; pass++) {
    const next = new Float32Array(w * depth);
    for (let z = 0; z < depth; z++) {
      for (let x = 0; x < w; x++) {
        let sum = 0;
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) sum += heights[Math.min(depth - 1, Math.max(0, z + dz)) * w + Math.min(w - 1, Math.max(0, x + dx))]!;
        next[z * w + x] = sum / 9;
      }
    }
    heights = next;
  }
  const at = (x: number, z: number) => heights[Math.min(depth - 1, Math.max(0, z)) * w + Math.min(w - 1, Math.max(0, x))]!;
  const round = (v: number) => Math.max(-SLOPE_MAX, Math.min(SLOPE_MAX, Math.round(v / SLOPE_STEP) * SLOPE_STEP));
  return (x, z) => {
    // Slopes in tiles per tile: east, and south (z runs back, north).
    const east = round(((at(x + 1, z) - at(x - 1, z)) / 2) * PX);
    const south = round(((at(x, z - 1) - at(x, z + 1)) / 2) * PX);
    const len = Math.hypot(east * SLOPE_LIGHT, 1, south * SLOPE_LIGHT);
    return [(-east * SLOPE_LIGHT) / len, 1 / len, (-south * SLOPE_LIGHT) / len];
  };
}

/** The voxels of the reading's columns [from, to) as faces merged into rectangles of one colour and one light (greedy meshing), in tiles. */
function mesh(reading: Reading, from: number, to: number): VoxelMesh {
  const { colour, depth, rise, shade } = reading;
  const w = reading.columns.length;
  const columns = reading.columns.map((c, x) => (x >= from && x < to ? c : emptyColumn(depth)));
  const height = Math.max(1, ...columns.map((c) => Math.max(...c.top)));
  const solid = (x: number, y: number, z: number) => {
    const c = columns[x];
    return !!c && z >= 0 && z < depth && y >= c.base[z]! && y < c.top[z]!;
  };
  const out = { positions: [] as number[], normals: [] as number[], colors: [] as number[], indices: [] as number[] };
  // The faces' looks (colour and normal), numbered from 1 for the masks.
  const looks: { rgb: number; normal: readonly number[] }[] = [];
  const lookIds = new Map<string, number>();
  const lookOf = (rgb: number, normal: readonly number[]) => {
    const key = `${rgb}:${normal.join()}`;
    let id = lookIds.get(key);
    if (id === undefined) lookIds.set(key, (id = looks.push({ rgb, normal })));
    return id;
  };
  const dims = [w, height, depth];
  for (const face of FACES) {
    // The face's axis (where it steps) and the two it spans.
    const axis = face.step.findIndex((v) => v !== 0);
    const [ua, va] = [0, 1, 2].filter((a) => a !== axis) as [number, number];
    const [uw, vh] = [dims[ua]!, dims[va]!];
    const mask = new Int32Array(uw * vh);
    for (let slice = 0; slice < dims[axis]!; slice++) {
      mask.fill(0);
      for (let v = 0; v < vh; v++) {
        for (let u = 0; u < uw; u++) {
          const p = [0, 0, 0];
          p[axis] = slice;
          p[ua] = u;
          p[va] = v;
          const [x, y, z] = p as [number, number, number];
          // Faces under the ground are never seen.
          if (!solid(x, y, z) || solid(x + face.step[0], y + face.step[1], z + face.step[2]) || (face.step[1] < 0 && y === 0)) continue;
          const rgb = colour(x, columns[x]!.source[z]! + y + (face.top ? 1 : 0));
          if (rgb) mask[v * uw + u] = lookOf(rgb - 1, shade && face.step[1] >= 0 ? shade(x, z) : face.normal);
        }
      }
      greedy(mask, uw, vh, (u0, v0, u1, v1, id) => {
        // The face's plane: the voxel's far side along a positive step.
        const plane = slice + (face.step[axis]! > 0 ? 1 : 0);
        const corner = (u: number, v: number) => {
          const p = [0, 0, 0];
          p[axis] = plane;
          p[ua] = u;
          p[va] = v;
          return p as [number, number, number];
        };
        const look = looks[id - 1]!;
        quad(out, [corner(u0, v0), corner(u1, v0), corner(u1, v1), corner(u0, v1)], face.normal, look.normal, look.rgb, rise);
      });
    }
  }
  const tops = new Float32Array(w * depth);
  columns.forEach((c, x) => c.top.forEach((t, z) => (tops[z * w + x] = t * rise)));
  return {
    positions: new Float32Array(out.positions),
    normals: new Float32Array(out.normals),
    colors: new Float32Array(out.colors),
    indices: new Uint32Array(out.indices),
    width: w,
    depth,
    tops,
    height: height * rise,
  };
}

/** Merges the cells of `mask` (`w` x `h`, 0: empty) into rectangles of one key, each handed to `emit` (cells [u0, u1) x [v0, v1)). */
export function greedy(mask: Int32Array, w: number, h: number, emit: (u0: number, v0: number, u1: number, v1: number, key: number) => void): void {
  for (let v = 0; v < h; v++) {
    for (let u = 0; u < w; ) {
      const key = mask[v * w + u]!;
      if (!key) {
        u++;
        continue;
      }
      let du = 1;
      while (u + du < w && mask[v * w + u + du] === key) du++;
      let dv = 1;
      grow: while (v + dv < h) {
        for (let k = 0; k < du; k++) if (mask[(v + dv) * w + u + k] !== key) break grow;
        dv++;
      }
      for (let y = v; y < v + dv; y++) mask.fill(0, y * w + u, y * w + u + du);
      emit(u, v, u + du, v + dv, key);
      u += du;
    }
  }
}

/** sRGB channel (0 to 255) to linear light, as the GPU's lighting expects. */
const linear = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

/** Adds a quad (grid corners, in order around it) facing `facing` (turned outwards by it), lit along `normal`, of colour `rgb`. */
function quad(out: { positions: number[]; normals: number[]; colors: number[]; indices: number[] }, corners: [number, number, number][], facing: readonly number[], normal: readonly number[], rgb: number, rise: number): void {
  const first = out.positions.length / 3;
  // Grid to tiles: pixels across and back are 1/16 of a tile, back is north (-z); the lowest layer reaches into the ground.
  const world = corners.map(([x, y, z]) => [x / PX, y === 0 ? -SKIRT : y * rise, -z / PX] as const);
  for (const p of world) {
    out.positions.push(p[0], p[1], p[2]);
    out.normals.push(normal[0]!, normal[1]!, normal[2]!);
    out.colors.push(linear(rgb >> 16), linear((rgb >> 8) & 255), linear(rgb & 255));
  }
  const [a, b, c] = world;
  if (!a || !b || !c) return;
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
  const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
  const turn = (e1[1] * e2[2] - e1[2] * e2[1]) * facing[0]! + (e1[2] * e2[0] - e1[0] * e2[2]) * facing[1]! + (e1[0] * e2[1] - e1[1] * e2[0]) * facing[2]!;
  // Counter-clockwise seen from outside.
  if (turn > 0) out.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  else out.indices.push(first, first + 2, first + 1, first, first + 3, first + 2);
}
