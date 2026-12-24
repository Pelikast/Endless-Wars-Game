import { composeSideCannons } from './blackcannon.js';
import type { TerrainId, UnitTypeId } from '@awm/engine';
import { ART_VERSION, ARMY_ORDER, type ArtKit } from './art.js';
import { AutotileLearner } from './autotile.js';
import { u16le, u16s, type GbaRom } from './bytes.js';
import { UNITS } from './gba.js';
import { GRAND_BOLT_CODES, isGrandBoltMap, readGrandBolt } from './dsgrandbolt.js';
import { textureImages, textureTiles } from './dstexture.js';
import { lz77File, type NdsRom } from './nds.js';

/** Dual Strike's map graphics (`readDsArt`): terrain, buildings and units, found by content in either build. */

/** Terrain palettes (data_02157ae4) start: 32 u16, then the tall kinds, the 480 tile models and those of the Grand Bolt's map. */
const DS_TERRAIN_PALETTES = [0, 4, 2, 0, 4, 3, 6, 2, 6, 4, 6, 6, 3, 2, 6, 1].flatMap(u16le);
/** Army style row of the unit textures (gUnit3dTextureBlocks, ITCM), from unit type 4 on. */
const DS_UNIT_ROW = [17, 1, 2, 3, 16, 18, 4, 5, 19, 20, 6, 7, 8, 9, 21, 10, 11, 12, 13, 14, 15, 22, 23].flatMap((v) => [...u16le(v), 0, 0]);
/** First colours of Orange Star's unit palette (gArmyPalettes, 10 rows: the five armies, then dimmed). */
const DS_ARMY_PALETTE = [0xd1, 0x3e, 0xff, 0x7f, 0x3f, 0x43, 0x7f, 0x3a];
/** Images below this number are 16x32 (Map3d_DrawMapTile); the others 16x16, 79 being plain ground. */
const DS_FLAT_FIRST = 79;

/** Map objects (Black Cannon, Black Obelisk, volcano...): 64x64 over 8 drawing slots, from these slots. */
const OBJECTS = [23, 31, 39, 47, 55, 63, 71];

/**
 * The map's texture files of each set (MapGfx_LoadTextures): flat 16x16 drawings, the first
 * image of the animated ones (sea, shores), the 16x32 ones. The normal and snow landscapes
 * share the first set; desert and wasteland draw with the second (rocky mountains, bushes,
 * sand shores), as the files' contents show.
 */
const TEXTURE_SETS = { normal: ['00c', '020', '015'], dry: ['010', '011', '016'] } as const;
/** BG palettes (16 rows of 16) of the landscapes, chosen like the textures by their contents. */
const LANDSCAPE_PALETTES = { normal: '00e', snow: '00f', desert: '012', wasteland: '013' } as const;
/** The Grand Bolt's map (`dsgrandbolt.ts`): its tile table, the Bolt's drawings (the first of three frames) and its palette. */
const GRAND_BOLT_FILES = { table: '002', texture: '024', palette: '014' } as const;
/** Tile codes with a model. */
const MODELS = 480;

/** Where the drawings sit in the kit's tiles (`ArtKit.bgTiles` layout). */
interface TileLayout {
  flatCount: number;
  tallFirst: number;
  hqFirst: number;
  objFirst: number;
}

/**
 * The map's tiles from one texture set: the flat drawings (4 tiles each), then the tall ones (8),
 * then the HQs (8), then the map objects (64).
 */
function mapTiles(flatPx: Uint8Array, animPx: Uint8Array, tallPx: Uint8Array, hqs: Uint8Array[]): { tiles: Uint8Array; layout: TileLayout } {
  const flatAndAnim = new Uint8Array(flatPx.length + animPx.length);
  flatAndAnim.set(flatPx);
  flatAndAnim.set(animPx, flatPx.length);
  const flat = textureImages(flatAndAnim, 16, 16);
  const flatCount = flat.length / 128;
  const tallFirst = flatCount * 4;
  const tall = textureImages(tallPx.subarray(0, DS_FLAT_FIRST * 256), 16, 32);
  const hqFirst = tallFirst + DS_FLAT_FIRST * 8;
  const objFirst = hqFirst + hqs.length * 8;
  const tiles = new Uint8Array((objFirst + OBJECTS.length * 64) * 32);
  OBJECTS.forEach((g, i) => tiles.set(textureTiles(tallPx.subarray(g * 256, g * 256 + 2048), 64, 64), (objFirst + i * 64) * 32));
  tiles.set(flat);
  tiles.set(tall, tallFirst * 32);
  hqs.forEach((h, a) => tiles.set(textureTiles(h.subarray(0, 256), 16, 32), (hqFirst + a * 8) * 32));
  return { tiles, layout: { flatCount, tallFirst, hqFirst, objFirst } };
}

/** The terrain drawing tables of the main module (data_02157ae4), from the start of its palettes. */
interface TerrainTables {
  /** The BG palette row of a terrain code. */
  palette(code: number): number;
  /** The kind of tall drawing `g` (0 a building, 2 drawn by the theme, others scenery). */
  tallKind(g: number): number;
  /** The drawing of tile code `cell` (data_02157bc4); plain ground past the 480 models. */
  model(cell: number): number;
  /** The same on the Grand Bolt's map (the table that follows), with the drawing's flip bits. */
  boltModel(cell: number): number;
}

function terrainTables(arm9: GbaRom, tp: number): TerrainTables {
  return {
    palette: (code) => arm9.u16(tp + code * 2),
    tallKind: (g) => arm9.u8(tp + 0x40 + g * 2),
    model: (cell) => (cell < MODELS ? arm9.u16(tp + 0xe0 + cell * 2) & 0x3fff : DS_FLAT_FIRST),
    boltModel: (cell) => (cell < MODELS ? arm9.u16(tp + 0xe0 + (MODELS + cell) * 2) : DS_FLAT_FIRST),
  };
}

/**
 * Blocks per tile code: the flat drawing, or plain ground under a tall one; the tall drawings
 * standing on codes, and the buildings, which take their owner's colours (the theme draws them
 * by kind, HQs by army).
 */
function readBlocks(table: Uint8Array, terrain: TerrainTables, layout: TileLayout): Pick<ArtKit, 'blocks' | 'tall' | 'tallBuildings'> {
  const { flatCount, tallFirst, hqFirst } = layout;
  const flatTile = (g: number) => (g - DS_FLAT_FIRST < flatCount ? (g - DS_FLAT_FIRST) * 4 : 0);
  const blocks = new Uint16Array(0x400 * 4);
  const tall: Record<number, [number, number]> = {};
  const tallBuildings: Record<string, [number, number]> = {};
  for (let cell = 0; cell < 0x400; cell++) {
    const code = (table[cell] ?? 0) & 0x1f;
    const g = terrain.model(cell);
    const ground = g < DS_FLAT_FIRST ? DS_FLAT_FIRST : g;
    const pal = g < DS_FLAT_FIRST ? terrain.palette(1) : terrain.palette(code);
    const first = flatTile(ground);
    for (let q = 0; q < 4; q++) blocks[cell * 4 + q] = (first + q) | (pal << 12);
    if (g >= DS_FLAT_FIRST) continue;
    if (terrain.tallKind(g) === 0 && PROPERTY_CODES.has(code)) {
      const kind = DS_TERRAINS[code];
      if (kind && kind !== 'hq' && !tallBuildings[kind]) tallBuildings[kind] = [tallFirst + g * 8, terrain.palette(code)];
    } else if (terrain.tallKind(g) !== 2) tall[cell] = [tallFirst + g * 8, terrain.palette(code)];
  }
  ARMY_ORDER.forEach((army, a) => (tallBuildings[`hq:${army}`] = [hqFirst + a * 8, terrain.palette(8)]));
  return { blocks, tall, tallBuildings };
}

/** Structure codes and whether their owner bits give a facing (down, up, left, right). */
const DRAWN_STRUCTURES: Record<number, [string, boolean]> = { 21: ['minicannon', true], 23: ['blackCrystal', false], 26: ['blackCannon', true], 28: ['volcano', false], 29: ['blackObelisk', false] };
const FACINGS = ['down', 'up', 'left', 'right'];
/**
 * Lines of a 64x64 map object's drawing that lie on its footprint: all of them for the volcano
 * (4x4 tiles), the first 48 for the others (3x3), whose last 16 are empty. Counted whole, these
 * would stand a tile too high, a drawing being laid on the bottom of its footprint.
 */
const objectHeight = (code: number) => (code === 28 ? 64 : 48);

/** The structures by the codes that stand for them: a map object (64x64) or a tall drawing (16x32). */
function readStructures(table: Uint8Array, terrain: TerrainTables, layout: TileLayout): NonNullable<ArtKit['structures']> {
  const { tallFirst, objFirst } = layout;
  const structures: Record<string, [number, number, number, number]> = {};
  for (let cell = 0; cell < MODELS; cell++) {
    const code = (table[cell] ?? 0) & 0x1f;
    const k = DRAWN_STRUCTURES[code];
    const g = terrain.model(cell);
    if (!k || g >= DS_FLAT_FIRST) continue;
    const key = k[1] ? `${k[0]}:${FACINGS[(table[cell] ?? 0) >> 5]}` : k[0];
    const obj = OBJECTS.indexOf(g);
    if (!structures[key]) structures[key] = obj >= 0 ? [objFirst + obj * 64, terrain.palette(code), 64, objectHeight(code)] : [tallFirst + g * 8, terrain.palette(code), 16, 32];
  }
  structures.destroyed = [objFirst + OBJECTS.indexOf(39) * 64, terrain.palette(26), 64, objectHeight(26)];
  return structures;
}

/**
 * The Black Cannon's two sides, composed from each tile set's own two drawings and added at the end of
 * it: the sets keep the same tile numbers, and every drawing of the ROM its place. As given when the
 * drawings are not the game's.
 */
function withSideCannons(structures: NonNullable<ArtKit['structures']>, sets: Uint8Array[]): { structures: NonNullable<ArtKit['structures']>; tiles: Uint8Array[] } {
  const [down, up] = [structures['blackCannon:down'], structures['blackCannon:up']];
  const size = down?.[2] ?? 0;
  if (!down || !up || up[2] !== size) return { structures, tiles: sets };
  const bytes = (size * size) / 2;
  const drawing = (tiles: Uint8Array, first: number) => tiles.subarray(first * 32, first * 32 + bytes);
  const composed = sets.map((tiles) => composeSideCannons(drawing(tiles, down[0]), drawing(tiles, up[0]), size));
  const tiles = sets.map((set, i) => {
    const sides = composed[i];
    if (!sides) return set;
    const out = new Uint8Array(set.length + bytes * 2);
    out.set(set);
    out.set(sides.left, set.length);
    out.set(sides.right, set.length + bytes);
    return out;
  });
  if (composed.some((sides) => !sides)) return { structures, tiles: sets };
  const first = (sets[0]?.length ?? 0) / 32;
  const added = { 'blackCannon:left': first, 'blackCannon:right': first + bytes / 32 };
  return { structures: { ...structures, ...Object.fromEntries(Object.entries(added).map(([key, at]) => [key, [at, down[1], size, down[3]]])) }, tiles };
}

/**
 * Units: 34 32x32 drawings per frame file; the texture block of each type by army style, from
 * the army style rows of gUnit3dTextureBlocks (rows 1-5, 108 bytes each, 16 bytes before `unitRow`).
 */
function readUnitTextures(arm9: GbaRom, unitRow: number, frames: Uint8Array[]): Pick<ArtKit, 'units' | 'unitTiles' | 'frames'> {
  const rows = unitRow - 16;
  const units: Partial<Record<UnitTypeId, number[]>> = {};
  for (let type = 1; type < UNITS.length; type++) {
    const id = UNITS[type];
    if (id) units[id] = ARMY_ORDER.map((_, a) => arm9.u32(rows + (a + 1) * 108 + type * 4));
  }
  const perFrame = (frames[0]?.length ?? 0) / 512;
  const unitTiles = new Uint8Array(perFrame * 3 * 512);
  frames.forEach((f, i) => unitTiles.set(textureImages(f.subarray(0, perFrame * 512), 32, 32), i * perFrame * 512));
  return { units, unitTiles, frames: [0, perFrame, perFrame * 2] };
}

/**
 * How the maps put tile codes side by side; buildings are drawn by kind and owner over plain ground, so their codes all draw the ground.
 * The Grand Bolt's map is read with its own table, as the game does (`boltTable`: with the others' its Bolt would teach seas and
 * rivers laid out like nothing the game draws), and the Bolt's own codes teach nothing: its picture is not made of blocks.
 */
function learnAutotile(table: Uint8Array, boltTable: Uint8Array | null, maps: [Uint16Array, number, number][], { blocks, tall }: Pick<ArtKit, 'blocks' | 'tall'>, tiles: Uint8Array, palette: Uint16Array): Pick<ArtKit, 'autotile' | 'blocks' | 'shapes'> {
  const learner = new AutotileLearner(table, 0x3ff);
  for (const [ids, w, h] of maps) learner.add(ids.map((c) => c & 0x3ff), w, h, boltTable && isGrandBoltMap(ids, boltTable) ? boltTable : table);
  const drawing = learner.result(blocks, tiles, palette, tall);
  const { autotile } = drawing;
  const drawnApart = (code: number) => PROPERTY_CODES.has(code) || GRAND_BOLT_CODES.has(code);
  for (const k of Object.keys(autotile)) if (drawnApart(Number(k.split(/[:|]/)[0]))) delete autotile[k];
  const plain = autotile['1'];
  if (plain) for (const c of PROPERTY_CODES) autotile[String(c)] = plain;
  return drawing;
}

/** A BG palette file: 16 rows of 16 colours. */
const bgPalette = (raw: Uint8Array) => u16s(raw, 0, 256).map((c) => c & 0x7fff);

/**
 * Dual Strike map graphics (sturmds decompilation: MapGfx_LoadTextures,
 * Map3d_LoadTextures, Map3d_DrawMapTile, Unit3d_GetTextureOffset). The map is
 * drawn in 3D from /bmap textures: 79 drawings of 16x32 (/bmap/015: mountains,
 * woods, buildings, standing on plain ground) then 16x16 ones (/bmap/00c, and
 * /bmap/020 for the animated sea and shores), each map tile code picking one
 * (data_02157bc4) in its terrain's palette (data_02157ae4, plus the owner's
 * army for buildings) of /bmap/00e. HQs come from one file per army
 * (/bmap/017-01b). Units are 32x32 (/bmap/01d-01f, three frames) drawn at tile size.
 * The other landscapes (map header +0x1A) change the palette, and desert and wasteland
 * the textures too (`TEXTURE_SETS`, `LANDSCAPE_PALETTES`).
 */
export function readDsArt(nds: NdsRom, table: Uint8Array, maps: [Uint16Array, number, number][]): ArtKit | null {
  const arm9 = nds.arm9();
  const file = (name: string) => {
    const raw = nds.file(`bmap/${name}`);
    return raw && (raw[0] === 0x10 ? lz77File(raw) : raw);
  };
  const sets = { normal: TEXTURE_SETS.normal.map(file), dry: TEXTURE_SETS.dry.map(file) };
  const palFiles = { normal: file(LANDSCAPE_PALETTES.normal), snow: file(LANDSCAPE_PALETTES.snow), desert: file(LANDSCAPE_PALETTES.desert), wasteland: file(LANDSCAPE_PALETTES.wasteland) };
  const frames = present(['01d', '01e', '01f'].map(file));
  const hqs = present(['017', '018', '019', '01a', '01b'].map(file));
  const tp = arm9.find(DS_TERRAIN_PALETTES);
  const unitRow = arm9.find(DS_UNIT_ROW);
  const armies = arm9.find(DS_ARMY_PALETTE);
  const [flatPx, animPx, tallPx] = sets.normal;
  if (!flatPx || !animPx || !tallPx || !palFiles.normal || !frames || !hqs || tp < 0 || unitRow < 16 || armies < 0) return null;
  const terrain = terrainTables(arm9, tp);
  const { tiles: bgTiles, layout } = mapTiles(flatPx, animPx, tallPx, hqs);
  const { blocks, tall, tallBuildings } = readBlocks(table, terrain, layout);
  const landscapes = dryLandscapes(sets.dry, hqs, layout, palFiles.desert, palFiles.wasteland);
  const { structures, tiles: [clearTiles, dryTiles] } = withSideCannons(readStructures(table, terrain, layout), landscapes ? [bgTiles, landscapes.tiles] : [bgTiles]);
  const armyPalettes = new Uint16Array(160);
  for (let i = 0; i < 160; i++) armyPalettes[i] = arm9.u16(armies + i * 2) & 0x7fff;
  const unitArt = readUnitTextures(arm9, unitRow, frames);
  const grandBolt = grandBoltOf(file, terrain, maps, DS_FLAT_FIRST + flatPx.length / 128);
  return {
    game: 'awds',
    version: ART_VERSION,
    bgTiles: clearTiles ?? bgTiles,
    // Snow is the snow landscape's palette (Dual Strike's weather leaves the map as it is); no rain palette.
    bgPalettes: palFiles.snow ? [bgPalette(palFiles.normal), bgPalette(palFiles.snow)] : [bgPalette(palFiles.normal)],
    armyPalettes,
    buildings: {},
    unitTiles: unitArt.unitTiles,
    units: unitArt.units,
    frames: unitArt.frames,
    ...learnAutotile(table, file(GRAND_BOLT_FILES.table), maps, { blocks, tall }, bgTiles, bgPalette(palFiles.normal)),
    tall,
    tallBuildings,
    unitSize: 32,
    structures,
    ...(landscapes ? { landscapes: { ...landscapes, tiles: dryTiles ?? landscapes.tiles } } : {}),
    ...(grandBolt ? { grandBolt } : {}),
  };
}

/** The Grand Bolt, from the files and tables of its map; `firstAnimated` is the model of the first animated drawing, whose place its drawings take. */
function grandBoltOf(file: (name: string) => Uint8Array | null, terrain: TerrainTables, maps: [Uint16Array, number, number][], firstAnimated: number): ArtKit['grandBolt'] {
  const table = file(GRAND_BOLT_FILES.table);
  const texture = file(GRAND_BOLT_FILES.texture);
  const palette = file(GRAND_BOLT_FILES.palette);
  const map = table && maps.find(([ids]) => isGrandBoltMap(ids, table));
  if (!table || !texture || !palette || !map) return undefined;
  const rows = bgPalette(palette);
  const colours = (code: number) => rows.slice(terrain.palette(code) * 16, terrain.palette(code) * 16 + 16);
  return readGrandBolt({ ids: map[0], width: map[1], table, model: terrain.boltModel, firstModel: firstAnimated, texture, colours }) ?? undefined;
}

/** The files, or null when one is missing. */
function present(files: (Uint8Array | null)[]): Uint8Array[] | null {
  const out: Uint8Array[] = [];
  for (const f of files) {
    if (!f) return null;
    out.push(f);
  }
  return out;
}

/** The desert and wasteland grounds: the second texture set, laid out like the first, in their palettes. */
function dryLandscapes(
  [flatPx, animPx, tallPx]: (Uint8Array | null)[],
  hqs: Uint8Array[],
  layout: TileLayout,
  desert: Uint8Array | null,
  wasteland: Uint8Array | null,
): ArtKit['landscapes'] {
  if (!flatPx || !animPx || !tallPx || !desert || !wasteland) return undefined;
  const dry = mapTiles(flatPx, animPx, tallPx, hqs);
  // The kit's tile numbers must point at the same drawings in both sets.
  if (Object.entries(layout).some(([k, v]) => dry.layout[k as keyof TileLayout] !== v)) return undefined;
  return { tiles: dry.tiles, palettes: { desert: bgPalette(desert), wasteland: bgPalette(wasteland) } };
}

/** Dual Strike terrain codes of the buildings (owner colours), and their kinds. */
const DS_TERRAINS: Partial<Record<number, TerrainId>> = { 6: 'city', 8: 'hq', 10: 'airport', 11: 'port', 14: 'base', 17: 'silo', 18: 'siloUsed', 20: 'lab', 22: 'comTower' };
const PROPERTY_CODES = new Set([6, 8, 10, 11, 14, 20, 22]);
