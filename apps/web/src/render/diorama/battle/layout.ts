import { PROPERTY_TERRAINS, type TerrainId, type UnitTypeId } from '@awm/engine';
import { battleSea } from '@awm/rom';
import type { BattlePiece, BattleSideView } from '../../battle/view.js';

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
/** How tall each side's backboard stands over its plinth's back edge (tiles): about the plinth's depth, as a diorama's painted board. */
export const BACKBOARD_HEIGHT = PLINTH_ROWS * 1.05;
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
  /** Its floor is the battle screen's paved one (a city's street, a base's yard: `paintFloor`), laid over its plain. */
  paved: boolean;
}

/** The two plinths side by side across the gap: their widths, and where the halves meet. */
export interface BattleLayout {
  widths: [number, number];
  /** Total width and depth of the set (tiles). */
  width: number;
  depth: number;
  /** The x of the middle of the gap, where the backdrops and skies meet. */
  middle: number;
}

/** Buildings: the battle screen shows them on its backdrop (streets, yards, an airfield, an HQ) and paves its floor (`groundKey`). */
const BUILDINGS: ReadonlySet<TerrainId> = new Set([...PROPERTY_TERRAINS, 'silo', 'siloUsed']);
/** A one-tile line running across the floor, under the formation: the figures stand on and around it. */
const LINES: ReadonlySet<TerrainId> = new Set(['road', 'river', 'pipe', 'pipeSeam', 'brokenSeam', 'bridge']);

/**
 * The terrains of a plinth `width` tiles wide for a `type` standing on `terrain`: the sea for
 * ships (a port's buildings behind them), woods or peaks on the back row with a plain before them,
 * a road, river or pipe running across under the formation (its middle `depth` deep), a beach on the sea's edge; any other
 * terrain (a building's or a structure's tile) is a plain: a building stands on the backdrop
 * behind, as on the battle screen, and the plinth takes its paved floor (`PlinthPlan.paved`).
 */
export function plinthTiles(type: UnitTypeId, terrain: TerrainId, width: number, depth = 0): TerrainId[] {
  const under = Math.floor(FORMATION_Z + depth * DEPTH_PER_UNIT);
  const rows: TerrainId[][] = [];
  const row = (t: TerrainId) => new Array<TerrainId>(width).fill(t);
  const sea = battleSea(type) || terrain === 'sea' || terrain === 'reef';
  for (let r = 0; r < PLINTH_ROWS; r++) {
    if (sea) rows.push(row(r === 0 && (terrain === 'reef' || terrain === 'port') ? terrain : 'sea'));
    else if (r === 0) rows.push(backRow(terrain, width));
    else if (terrain === 'shoal') rows.push(row(r === PLINTH_ROWS - 1 ? 'sea' : 'shoal'));
    else if (LINES.has(terrain) && r === under) rows.push(row(terrain === 'bridge' ? 'road' : terrain));
    else rows.push(row('plain'));
  }
  return rows.flat();
}

/** The back row: the woods' trees or the mountain's peaks. */
function backRow(terrain: TerrainId, width: number): TerrainId[] {
  return new Array<TerrainId>(width).fill(terrain === 'wood' || terrain === 'mountain' ? terrain : 'plain');
}

/**
 * The plinth for a side standing on `terrain` whose formation reaches `reach` battle pixels from
 * the middle, its middle `depth` deep on the battle screen (a large figure's own: a Piperunner
 * stands back, on its pipe).
 */
export function plinthPlan(type: UnitTypeId, terrain: TerrainId, reach: number, depth = 0): PlinthPlan {
  const width = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.ceil((reach + OUTER_MARGIN) / PX_PER_TILE - GAP / 2)));
  return { width, rows: PLINTH_ROWS, tiles: plinthTiles(type, terrain, width, depth), paved: BUILDINGS.has(terrain) && !battleSea(type) };
}

/** The two plinths side by side, `GAP` apart: the two armies face each other across it. */
export function battleLayout(left: PlinthPlan, right: PlinthPlan): BattleLayout {
  return { widths: [left.width, right.width], width: left.width + GAP + right.width, depth: Math.max(left.rows, right.rows), middle: left.width + GAP / 2 };
}

/** The x of plinth `i`'s west edge. */
export const plinthX = (layout: BattleLayout, i: 0 | 1): number => (i === 0 ? 0 : layout.widths[0] + GAP);

/**
 * Where a foot of the battle screen stands on side `i` (`side`: flying, a large flying figure's
 * rise, a large land figure's drawing reaching below its foot): `d` battle pixels from the middle,
 * `y` up (negative), `z` towards the viewer. A large figure on land stands on the bottom of its
 * drawing, never sunk into the plinth. Returns x, the height above the ground under it, and z (tiles), in `out`.
 */
export function footAt(layout: BattleLayout, i: 0 | 1, side: Pick<BattleSideView, 'air' | 'lift' | 'sink'>, d: number, y: number, z: number, out: [number, number, number]): [number, number, number] {
  const across = GAP / 2 + d / PX_PER_TILE;
  out[0] = layout.middle + (i === 0 ? -across : across);
  out[1] = (side.air ? HOVER - y - side.lift : side.sink - y) / PX_PER_TILE;
  out[2] = FORMATION_Z + z * DEPTH_PER_UNIT;
  return out;
}

/**
 * A flying side's projectile `y` under its figures' feet has fallen below its floor: on the battle
 * screen it has left the panel's bottom, where the game draws no land, only a sea of clouds.
 */
export const underFloor = (side: Pick<BattleSideView, 'air' | 'lift'>, y: number): boolean => side.air && y + side.lift > HOVER;

/**
 * The pieces from `from` on that are layers of one figure (a hull and its turret, a tank and its
 * crew, drawn one after the other with the same foot): the index past the last one, `from + 1` for
 * a piece that is alone.
 */
export function figureEnd(pieces: readonly BattlePiece[], from: number): number {
  const first = pieces[from];
  let end = from + 1;
  if (first?.kind !== 'figure') return end;
  for (let p = pieces[end]; p && p.kind === 'figure' && p.d === first.d && p.y === first.y && p.z === first.z; p = pieces[++end]);
  return end;
}

/** How far the lowest of the pictures `from` to `end` reaches below its foot (battle pixels, down positive). */
export function lowestRow(pieces: readonly BattlePiece[], from: number, end: number): number {
  let low = -Infinity;
  for (let k = from; k < end; k++) {
    const p = pieces[k]!;
    low = Math.max(low, (p.oy - p.picture.oy + p.picture.c.height) * p.scale);
  }
  return low;
}
