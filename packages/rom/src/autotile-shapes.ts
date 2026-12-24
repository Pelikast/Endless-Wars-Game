/**
 * What a drawing of each terrain shows of its neighbourhood (which sides it joins, where its
 * coast, its mountain top or its shadow are), so that a neighbourhood the game's maps never show
 * still gets a drawing facing the right way. The joins are the ones the three games' own maps draw.
 */

/** Neighbourhood class of a terrain code, for the autotile keys. */
const GROUP = 'llrmfdhwhhhhbshpphhwh';
export const group = (code: number): string => (code < 0 ? 'x' : code >= 21 ? 'h' : (GROUP[code] ?? 'l'));

/**
 * One terrain's features. A vector has one bit per feature, the `hard` ones first: a drawing
 * must show those, the rest (shadows, how a beach goes on) it shows when a drawing or quarters
 * allow.
 */
export interface ShapeSpec {
  /**
   * Vector of a neighbourhood: neighbour groups N, NE, E, SE, S, SW, W, NW, off the map counting
   * as the terrain itself (`g`, for what joins) or as nothing (`map`, for tops and shadows).
   */
  vector: (g: readonly string[], map: readonly string[]) => string;
  hard: number;
  /** Features each quarter shows (top left, top right, bottom left, bottom right). */
  quarters: readonly (readonly number[])[];
  /** False for a vector no neighbourhood gives (nothing to compose for it). */
  possible?: (vector: string) => boolean;
}

const bit = (b: boolean) => (b ? '1' : '0');
const bits = (all: readonly boolean[]) => all.map(bit).join('');
/** Groups of the sides, N, E, S, W. */
const sides = (g: readonly string[]) => [0, 2, 4, 6].map((i) => g[i]!);

/**
 * Sides joined by a road or a river, N, E, S, W. The games draw no dead end for them: with one
 * neighbour (or none) they run straight on.
 */
function line(g: readonly string[], joins: string): string {
  const s = sides(g).map((c) => joins.includes(c));
  const n = s.filter(Boolean).length;
  if (n === 1) {
    const i = s.indexOf(true);
    s[(i + 2) % 4] = true;
  } else if (n === 0) s[1] = s[3] = true;
  return bits(s);
}

/** The shadow a tall neighbour to the west casts: a mountain, a wood or a building. */
const shaded = (map: readonly string[]) => bit('mfh'.includes(map[6]!));

/** A road or river runs out of two sides at least (`line`). */
const running = (v: string) => [...v.slice(0, 4)].filter((c) => c === '1').length > 1;

/** Line terrains: each quarter shows the two sides it lies on. */
const LINE_QUARTERS = [[0, 3], [0, 1], [2, 3], [2, 1]];

/** Water, for the sea: anything else to a side is a coast (ports stand on the land). */
const SEA_WATER = 'wsbr';

/** A sea's coast: its sides, then the corners (NE, SE, SW, NW) where only the diagonal is land. */
function coast(g: readonly string[]): string {
  const land = g.map((c) => !SEA_WATER.includes(c));
  const corner = (i: number) => land[i]! && !land[i - 1]! && !land[(i + 1) % 8]!;
  return bits([...[0, 2, 4, 6].map((i) => land[i]!), ...[1, 3, 5, 7].map(corner)]);
}

/** A shoal's sides with land (sand), then those where another shoal carries the beach on. */
function beach(g: readonly string[]): string {
  return bits([...sides(g).map((c) => !'wsbr'.includes(c)), ...sides(g).map((c) => c === 's')]);
}

/** A bridge's axis (or a pipe seam's), 1 vertical: that of what it carries, else from land to land. */
function axis(g: readonly string[], carried: string): string {
  const score = (c: string) => (carried.includes(c) ? 4 : 'wrs'.includes(c) ? 0 : 1);
  const [n, e, s, w] = sides(g).map(score) as [number, number, number, number];
  return bit(n + s > e + w);
}

const straight = (carried: string): ShapeSpec => ({ vector: (g) => axis(g, carried), hard: 1, quarters: [[0], [0], [0], [0]] });

/** By terrain code (`TERRAIN_CODE_OF`): the terrains whose drawing depends on the neighbourhood. */
export const SHAPES: Readonly<Record<number, ShapeSpec>> = {
  // Plain: the top of a mountain below it, the western shadow.
  1: { vector: (_, map) => bit(map[4] === 'm') + shaded(map), hard: 1, quarters: [[1], [], [0, 1], [0]] },
  // River: flows into rivers, the sea (its mouth) and under bridges.
  2: { vector: (g) => line(g, 'rwb'), hard: 4, quarters: LINE_QUARTERS, possible: running },
  // Mountain: the top of the mountain below; a low drawing where the tile above cannot show its own top.
  3: { vector: (_, map) => bit(map[4] === 'm') + bit('lm'.includes(map[0]!)), hard: 1, quarters: [[1], [1], [0, 1], [0, 1]] },
  // Road: joins roads and bridges, not the buildings.
  5: { vector: (g, map) => line(g, 'db') + shaded(map), hard: 4, quarters: [[0, 3, 4], [0, 1], [2, 3, 4], [2, 1]], possible: running },
  // A corner only counts where neither side beside it is land.
  7: { vector: coast, hard: 8, quarters: [[0, 3, 7], [0, 1, 4], [2, 3, 6], [2, 1, 5]], possible: (v) => [0, 1, 2, 3].every((i) => v[4 + i] === '0' || (v[i] === '0' && v[(i + 1) % 4] === '0')) },
  12: straight('db'),
  // A side is land or another shoal, not both.
  13: { vector: beach, hard: 4, quarters: [[0, 3, 4, 7], [0, 1, 4, 5], [2, 3, 6, 7], [2, 1, 6, 5]], possible: (v) => [0, 1, 2, 3].every((i) => v[i] === '0' || v[4 + i] === '0') },
  // Pipe: joins pipes and seams.
  15: { vector: (g) => bits(sides(g).map((c) => c === 'p')), hard: 4, quarters: LINE_QUARTERS },
  16: straight('p'),
};

/** Every vector of `length` bits. */
export function vectors(length: number): string[] {
  let out = [''];
  for (let i = 0; i < length; i++) out = out.flatMap((v) => [`${v}0`, `${v}1`]);
  return out;
}

const [RIVER, SEA] = [2, 7];

/**
 * A river's tile out in the sea, two sides next to each other being open water: drawn as the sea
 * (AW2 lays such a mouth), a meeting of rivers would leave bits of their banks in the water.
 */
const outAtSea = (g: readonly string[]) => sides(g).some((c, i, all) => c === 'w' && all[(i + 1) % 4] === 'w');

/** Key of `AutotileShapes`: code of the terrain it is drawn as and vector; null for a terrain without shapes. */
export function shapeKey(code: number, g: readonly string[], map: readonly string[]): string | null {
  const as = code === RIVER && outAtSea(g) ? SEA : code;
  const spec = SHAPES[as];
  return spec ? `${as}:${spec.vector(g, map)}` : null;
}
