import { PROPERTY_TERRAINS, type TerrainId, type UnitTypeId } from '@awm/engine';
import { battleSea } from '@awm/rom';

/**
 * The HD-2D battle's set, pure: the two tiles that fight as two small plinths of land facing each
 * other across a gap (the left side's on the left, as on the battle screen), each a patch of its
 * tile's terrain, and where a picture of the battle screen stands on them. World units are tiles
 * (x east, y up, z towards the viewer); the battle screen's pixels map to `PX_PER_TILE` per tile,
 * so its figures are drawn twice as fine as the plinths' 16-pixel ground blocks.
 */

/** Battle screen pixels per tile. */
export const PX_PER_TILE = 32;
/** Rows of a plinth: the back row, where its scenery stands (trees, peaks, houses), and the floor the figures stand on. */
export const PLINTH_ROWS = 6;
/** The row (from the back edge, tiles) the middle of a formation stands on. */
export const FORMATION_Z = 3.5;
/**
 * The battle screen's depth (z, -80 far to 80 near) to tiles: its formations stand four and a
 * half tiles deep, so that seen from the battle camera's angle they spread down the screen as on
 * the battle screen (0.42 pixel down per unit), the five figures clear of each other.
 */
export const DEPTH_PER_UNIT = 0.9 / PX_PER_TILE;
/** The gap between the plinths (tiles). */
export const GAP = 0.5;
/** A plinth's width: enough for its formation's reach, within these (tiles). */
const MIN_WIDTH = 3;
const MAX_WIDTH = 7;
/** Room left beyond a formation's outer edge (battle pixels). */
const OUTER_MARGIN = 10;
/** How high flying figures stand above their plinth (battle pixels). */
export const HOVER = 64;

/** One plinth: its size in tiles and its tiles' terrains, row by row from the back. */
export interface PlinthPlan {
  width: number;
  rows: number;
  tiles: TerrainId[];
}

/**
 * Where the two plinths stand: side by side across the gap, or, on a screen standing upright,
 * staggered (the right one in front of the left, a little under it), so that both are as large
 * as the narrow screen allows while still facing each other.
 */
export interface BattleLayout {
  widths: [number, number];
  /** Each plinth's back-left corner (x, z tiles). */
  origins: [[number, number], [number, number]];
  /** Total width and depth of the set (tiles). */
  width: number;
  depth: number;
  /** Where the halves meet across (the backdrops' and skies' seam), and the middle of the formations in depth (tiles). */
  middle: number;
  centreZ: number;
  upright: boolean;
}

/** Terrains that hold up their own scenery on the back row (their drawings stand). */
const BUILDINGS: ReadonlySet<TerrainId> = new Set([...PROPERTY_TERRAINS, 'silo', 'siloUsed']);
/** A one-tile line running across the floor, under the formation: the figures stand on and around it. */
const LINES: ReadonlySet<TerrainId> = new Set(['road', 'river', 'pipe', 'pipeSeam', 'brokenSeam', 'bridge']);

/**
 * The terrains of a plinth `width` tiles wide for a `type` standing on `terrain`: the sea for
 * ships (a port's buildings behind them), woods, peaks or buildings on the back row with a plain
 * before them, a road, river or pipe running across under the formation, a beach on the sea's
 * edge; any other terrain (a structure's tile) is a plain.
 */
export function plinthTiles(type: UnitTypeId, terrain: TerrainId, width: number): TerrainId[] {
  const rows: TerrainId[][] = [];
  const row = (t: TerrainId) => new Array<TerrainId>(width).fill(t);
  const sea = battleSea(type) || terrain === 'sea' || terrain === 'reef';
  for (let r = 0; r < PLINTH_ROWS; r++) {
    if (sea) rows.push(row(r === 0 && (terrain === 'reef' || terrain === 'port') ? terrain : 'sea'));
    else if (r === 0) rows.push(backRow(terrain, width));
    else if (terrain === 'shoal') rows.push(row(r === PLINTH_ROWS - 1 ? 'sea' : 'shoal'));
    else if (LINES.has(terrain) && r === Math.floor(FORMATION_Z)) rows.push(row(terrain === 'bridge' ? 'road' : terrain));
    else rows.push(row('plain'));
  }
  return rows.flat();
}

/** The back row: the terrain's own scenery (an HQ or a lab in the middle of a street of houses). */
function backRow(terrain: TerrainId, width: number): TerrainId[] {
  const out = new Array<TerrainId>(width).fill('plain');
  if (terrain === 'wood' || terrain === 'mountain') return out.fill(terrain);
  if (!BUILDINGS.has(terrain)) return out;
  if (terrain !== 'hq' && terrain !== 'lab') return out.fill(terrain);
  out.fill('city');
  out[Math.floor(width / 2)] = terrain;
  return out;
}

/** The plinth for a side standing on `terrain` whose formation reaches `reach` battle pixels from the middle. */
export function plinthPlan(type: UnitTypeId, terrain: TerrainId, reach: number): PlinthPlan {
  const width = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.ceil((reach + OUTER_MARGIN) / PX_PER_TILE - GAP / 2)));
  return { width, rows: PLINTH_ROWS, tiles: plinthTiles(type, terrain, width) };
}

/** On an upright screen: how far the right plinth stands out beyond the wider one's east edge, and the gap between them in depth (tiles). */
const STAGGER = 1.4;
const DEPTH_GAP = 0.6;

/** The two plinths side by side, `GAP` apart, or staggered for an `upright` screen. */
export function battleLayout(left: PlinthPlan, right: PlinthPlan, upright = false): BattleLayout {
  const widths: [number, number] = [left.width, right.width];
  if (!upright) {
    return { widths, origins: [[0, 0], [left.width + GAP, 0]], width: left.width + GAP + right.width, depth: Math.max(left.rows, right.rows), middle: left.width + GAP / 2, centreZ: FORMATION_Z, upright };
  }
  // The set is as narrow as the wider plinth and the stagger: the right one under the left, a little out to the right.
  const width = Math.max(left.width, right.width) + STAGGER;
  const rightX = width - right.width;
  const rightZ = left.rows + DEPTH_GAP;
  return { widths, origins: [[0, 0], [rightX, rightZ]], width, depth: rightZ + right.rows, middle: (rightX + left.width) / 2, centreZ: FORMATION_Z + rightZ / 2, upright };
}

/**
 * Where a foot of the battle screen stands on side `i`: `d` battle pixels from the middle, `y`
 * up (negative), `z` towards the viewer; `air`: a flying side, `lift`: its large figure's rise.
 * Returns x, the height above the ground under it, and z (tiles), in `out`.
 */
export function footAt(layout: BattleLayout, i: 0 | 1, d: number, y: number, z: number, air: boolean, lift: number, out: [number, number, number]): [number, number, number] {
  const [ox, oz] = layout.origins[i];
  // From the plinth's inner edge: the left one's east edge, the right one's west edge.
  out[0] = i === 0 ? ox + layout.widths[0] - d / PX_PER_TILE : ox + d / PX_PER_TILE;
  out[1] = (air ? HOVER - y - lift : -y) / PX_PER_TILE;
  out[2] = oz + FORMATION_Z + z * DEPTH_PER_UNIT;
  return out;
}
