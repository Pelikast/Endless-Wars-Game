import type { AutotileShapes } from './autotile.js';
import type { BattleFace } from './battle.js';
import type { GameId, Landscape, UnitTypeId } from '@awm/engine';
import { ARMIES } from './gba.js';
import type { MeteorKit } from './gbameteor.js';
import { putEntry, putTile, rgb555 } from './pixels.js';

export { rgb555 };

/**
 * Map graphics read from the player's ROM (terrain tiles, buildings, unit
 * sprites and their palettes), kept on the device like the missions and drawn
 * by the client's ROM theme. Nothing here is ever committed or sent.
 *
 * This file holds the kit and what the client draws from it; the readers are in `gbaart.ts`
 * and `dsart.ts`, the choice of each tile's block in `autotile.ts`.
 *
 * AW2 (`readAw2Art`; see docs/research/README.md, "Map graphics"):
 * - the map tileset is LZ77 data loaded at 0x06008000 (BG char block 2): 768 4bpp tiles;
 * - each map tile id (the u16 of the maps) is a 16x16 block of four tilemap entries
 *   (tile, flips, palette), 0x400 blocks right before the tile id -> terrain table;
 * - the three weather palettes (clear, rain, snow: 8 BG palettes each) come right before the blocks;
 * - the properties (HQs, bases, cities, airports, ports, labs, silos) are not background tiles
 *   (the tiles 0x280.. of the set repeat bits of them and of the structures): the game lays 16x32
 *   sprites over plain blocks, clear or snowy, in the OBJ palettes of their owner's army
 *   (`tallBuildings`, `tallSnow`; `readAw2Objects`, `gbastructures.ts`);
 * - units are 16x16 sprites (four tiles each, three animation frames) indexed by
 *   army and unit type (sub_080261A4), coloured by the same army palettes;
 * - the structures are sprites over plain blocks (`readAw2Structures`, `gbastructures.ts`).
 *
 * AW1 (`readAw1Art`, `gbaart.ts`): same tileset and block formats with the block quarters in
 * another order; units are background tiles copied frame by frame; buildings
 * are 16x32 sprites (`tallBuildings`, like Dual Strike's, with snowy ones).
 *
 * Dual Strike (`readDsArt`, `dsart.ts`): the map is drawn in 3D from 16x16 textures, cut
 * here into the same tiles and blocks; mountains, woods and buildings are
 * 16x32 drawings standing on their tile (`tall`), units 32x32 sprites drawn at
 * tile size (`unitSize`).
 */
export interface ArtKit {
  game: GameId;
  /** `ART_VERSION` of the reader. */
  version: number;
  /** 4bpp 8x8 tiles of the map tileset. */
  bgTiles: Uint8Array;
  /**
   * Four tilemap entries (top left, top right, bottom left, bottom right) per map tile id: the
   * game's 0x400, then those composed for `shapes`.
   */
  blocks: Uint16Array;
  /**
   * BG palettes per weather: clear, snow, rain (128 BGR555 colours each on GBA). Dual Strike has
   * no rain palette, and its snow one is the snow landscape's (its weather leaves the map as it is).
   */
  bgPalettes: Uint16Array[];
  /** 16-colour palettes: the five armies, then the same five dimmed (units that have moved). */
  armyPalettes: Uint16Array;
  /** Kept for the kit format and unused: every reader sets `{}` (the buildings are `tallBuildings`). It once held 16x16 drawings, first `bgTiles` tile by kind. */
  buildings: Record<string, number>;
  /** 4bpp unit sprite sheet: sprite n is tiles 4n..4n+3. */
  unitTiles: Uint8Array;
  /** Sprite index per unit type, one per army (`ARMY_ORDER`). */
  units: Partial<Record<UnitTypeId, number[]>>;
  /** Offset added to a sprite index for each animation frame. */
  frames: number[];
  /** Map tile id for a terrain and its neighbourhood, learned from the game's own maps (`autotile.ts`). */
  autotile: Record<string, number>;
  /** What draws the neighbourhoods those maps never show. Absent from kits read before. */
  shapes?: AutotileShapes;
  /**
   * Dual Strike: 16x32 drawings standing on map tile ids (reaching into the
   * tile above): [first `bgTiles` tile of 2x4 tiles in rows, palette].
   */
  tall?: Record<number, [number, number]>;
  /**
   * Dual Strike, AW1 and AW2: 16x32 building drawings, keys kind, `hq:army` or `kind:neutral`:
   * [first tile, palette of the neutral one]; an army's is that palette + its index + 1.
   */
  tallBuildings?: Record<string, [number, number]>;
  /** AW1 and AW2: tiles from a building drawing to its snowy one (`tallBuildings`). */
  tallSnow?: number;
  /** Unit sprite size in pixels (16; Dual Strike 32, drawn at tile size). */
  unitSize?: number;
  /**
   * Dual Strike and AW2: structure drawings [first tile, palette, width, height in
   * pixels], keys type or `type:facing`, and `destroyed`; they stand on the
   * bottom of the footprint, centred. Dual Strike's are in the map's look, AW2's in
   * `structureSheet`.
   */
  structures?: Record<string, [number, number, number, number]>;
  /**
   * AW2: the tiles (in rows) and palette rows of its `structures`, sprites the game lays over
   * plain ground (`readAw2Structures`). Row 0 is Black Hole's colours, row 1 takes its place when
   * Black Hole does not play, row 2 is the volcano's. Absent from kits read before.
   */
  structureSheet?: { tiles: Uint8Array; palette: Uint16Array };
  /**
   * AW1 / AW2: dialogue pictures by face id without the game ("nell", "soldier:blueMoon"), by
   * mood (Dual Strike's are in its `BattleKit`).
   */
  portraits?: Record<string, BattleFace>;
  /** The walking drawings of the units on the move (`readDsWalk`, `withWalk`). */
  walk?: UnitWalk;
  /**
   * Dual Strike: the ground of the desert and wasteland landscapes (map header +0x1A,
   * `MapDef.landscape`): their own tiles, laid out like `bgTiles`, and BG palettes. Absent from
   * kits read before.
   */
  landscapes?: { tiles: Uint8Array; palettes: Partial<Record<Landscape, Uint16Array>> };
  /** AW1 / AW2: Sturm's meteor (`readGbaMeteor`). Absent from kits read before. */
  meteor?: MeteorKit;
  /** Dual Strike: the Grand Bolt (`readGrandBolt`). Absent from kits read before. */
  grandBolt?: GrandBoltArt;
}

/**
 * Dual Strike's Grand Bolt (Means to an End), which the game draws as ground in colours of its
 * own: one 16x16 drawing (four tiles: top left, top right, bottom left, bottom right) per map
 * tile it covers, as that map lays them.
 */
export interface GrandBoltArt {
  /** Width of the picture in map tiles (`cells` gives its height). */
  width: number;
  /** 4bpp 8x8 tiles. */
  tiles: Uint8Array;
  /** Its 16 colours. */
  palette: Uint16Array;
  /** First tile of each map tile's drawing, in rows from the picture's top left; -1 where the Bolt leaves the ground alone. */
  cells: Int16Array;
  /** Where its weak points are in the picture (x, y in map tiles). */
  weakPoints: [number, number][];
  /** First tile of a destroyed weak point's drawing: the body it becomes. */
  destroyed: number;
}

/** What a map is drawn with: the tiles (`bgTiles` layout) and BG palette of its landscape and weather. */
export interface MapLook {
  tiles: Uint8Array;
  palette: ArrayLike<number>;
}

/** The kit's clear look: its own tiles in the clear palette. */
export const clearLook = (kit: ArtKit): MapLook => ({ tiles: kit.bgTiles, palette: kit.bgPalettes[0]! });

/** One step of a walking cycle: frame in `UnitWalk.tiles` counted from the unit's first, mirrored, length in 1/60 s. */
export type WalkStep = [frame: number, mirrored: boolean, ticks: number];

/** Headings of the walking cycles, in the order of the games' direction numbers (sturmds UnitShowTask frames 0-3). */
export const WALK_HEADINGS = ['left', 'right', 'down', 'up'] as const;
export type WalkHeading = (typeof WALK_HEADINGS)[number];

/**
 * Map units on the move: square frames of `size` pixels (8x8 4bpp tiles in rows, coloured by the army
 * palettes), centred on the tile and standing on its bottom (AW1 and AW2: `GBA_WALK_DROP` below it),
 * drawn at `unitSize` pixels per tile.
 */
export interface UnitWalk {
  size: number;
  tiles: Uint8Array;
  /** First frame per unit type, one per army (`ARMY_ORDER`). */
  units: Partial<Record<UnitTypeId, number[]>>;
  /** Looping cycle per unit type and heading (`WALK_HEADINGS` order). */
  cycles: Partial<Record<UnitTypeId, WalkStep[][]>>;
  /** The frames' own colours, a row of 16 per army (`ARMY_ORDER`): AW2's. Absent: the army palettes. */
  palettes?: Uint16Array;
}

export const ART_VERSION = 10;

/** Army order of the palettes and of `ArtKit.units`. */
export const ARMY_ORDER = ARMIES.slice(1) as string[];

/** RGBA pixels (16x16) of a map tile id, in a look (`MapLook`; clear by default). */
export function blockPixels(kit: ArtKit, id: number, look: MapLook = clearLook(kit)): Uint8ClampedArray {
  const out = new Uint8ClampedArray(16 * 16 * 4);
  for (let q = 0; q < 4; q++) putEntry(out, look.tiles, kit.blocks[id * 4 + q] ?? 0, look.palette, (q & 1) * 8, (q >> 1) * 8);
  return out;
}

/** Neutral buildings' palette: Orange Star's (the first of `armyPalettes`) shades turned grey (the game recolours them the same way). */
function neutralPalette(armyPalettes: Uint16Array): Uint16Array {
  return armyPalettes.slice(0, 16).map((c, i) => {
    if (i < 2 || i > 7) return c;
    const [r, g, b] = rgb555(c);
    const l = Math.min(31, Math.round(((r * 0.3 + g * 0.59 + b * 0.11) / 255) * 31 * 1.08));
    return l | (l << 5) | (l << 10);
  });
}

/** Palette of an army (index in `ARMY_ORDER`, -1 = neutral), dimmed for units that have moved. */
export function armyPalette(kit: ArtKit, army: number, dim = false): Uint16Array {
  if (army >= 0) return kit.armyPalettes.subarray((army + (dim ? 5 : 0)) * 16, (army + (dim ? 5 : 0)) * 16 + 16);
  return neutralPalette(kit.armyPalettes);
}

/** RGBA pixels (`kit.unitSize` square, 16 by default) of unit sprite `n` (colour 0 transparent). */
export function spritePixels(kit: ArtKit, n: number, pal: ArrayLike<number>): Uint8ClampedArray {
  const size = kit.unitSize ?? 16;
  const side = size / 8;
  const out = new Uint8ClampedArray(size * size * 4);
  for (let q = 0; q < side * side; q++) putTile(out, kit.unitTiles, n * side * side + q, pal, 0, (q % side) * 8, Math.floor(q / side) * 8, false, false, true, size);
  return out;
}

/** RGBA pixels (`walk.size` square) of walking frame `frame`, mirrored or not (colour 0 transparent). */
export function walkPixels(walk: UnitWalk, frame: number, pal: ArrayLike<number>, mirrored: boolean): Uint8ClampedArray {
  const size = walk.size;
  const side = size / 8;
  const out = new Uint8ClampedArray(size * size * 4);
  for (let q = 0; q < side * side; q++) {
    const col = q % side;
    putTile(out, walk.tiles, frame * side * side + q, pal, 0, (mirrored ? side - 1 - col : col) * 8, Math.floor(q / side) * 8, mirrored, false, true, size);
  }
  return out;
}

/**
 * RGBA pixels (16x32, or `w`x`h`) of a standing drawing (Dual Strike's, AW1's buildings), tiles in
 * rows, in BG palette row `palette` of a look (clear by default; colour 0 transparent).
 */
export function tallPixels(kit: ArtKit, first: number, palette: number, w = 16, h = 32, look: MapLook = clearLook(kit)): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  const cols = w / 8;
  for (let q = 0; q < (w * h) / 64; q++) putTile(out, look.tiles, first + q, look.palette, palette * 16, (q % cols) * 8, Math.floor(q / cols) * 8, false, false, true, w);
  return out;
}
