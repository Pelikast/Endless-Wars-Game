import type { TerrainId, UnitTypeId } from '@awm/engine';
import { ART_VERSION, ARMY_ORDER, AutotileLearner, type ArtKit } from './art.js';
import { u16le, u16s } from './bytes.js';
import { UNITS } from './gba.js';
import { lz77File, type NdsRom } from './nds.js';

/** Terrain palettes (data_02157ae4) start: 32 u16, then the tall kinds and the 480 tile models. */
const DS_TERRAIN_PALETTES = [0, 4, 2, 0, 4, 3, 6, 2, 6, 4, 6, 6, 3, 2, 6, 1].flatMap(u16le);
/** Army style row of the unit textures (gUnit3dTextureBlocks, ITCM), from unit type 4 on. */
const DS_UNIT_ROW = [17, 1, 2, 3, 16, 18, 4, 5, 19, 20, 6, 7, 8, 9, 21, 10, 11, 12, 13, 14, 15, 22, 23].flatMap((v) => [...u16le(v), 0, 0]);
/** First colours of Orange Star's unit palette (gArmyPalettes, 10 rows: the five armies, then dimmed). */
const DS_ARMY_PALETTE = [0xd1, 0x3e, 0xff, 0x7f, 0x3f, 0x43, 0x7f, 0x3a];
/** Images below this number are 16x32 (Map3d_DrawMapTile); the others 16x16, 79 being plain ground. */
const DS_FLAT_FIRST = 79;

/** Cuts a linear 4bpp texture (`width` pixels wide) into 8x8 tiles, row by row. */
function textureTiles(px: Uint8Array, width: number, height: number): Uint8Array {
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

/** Map objects (Black Cannon, Black Obelisk, volcano...): 64x64 over 8 drawing slots, from these slots. */
const OBJECTS = [23, 31, 39, 47, 55, 63, 71];

/**
 * The map's texture files of each set (MapGfx_LoadTextures): flat 16x16 drawings, the first
 * image of the animated ones (sea, shores), the 16x32 ones. The normal and snow landscapes
 * share the first set; desert and wasteland draw with the second (rocky mountains, bushes,
 * sand shores), as the files' contents show.
 */
const TEXTURE_SETS = { normal: ['00c', '020', '015'], dry: ['010', '011', '016'] } as const;
/** BG palettes (16 rows of 16) of the landscapes, chosen like the textures by their contents (`/bmap/014` is left out: an unused yellow-sea desert). */
const LANDSCAPE_PALETTES = { normal: '00e', snow: '00f', desert: '012', wasteland: '013' } as const;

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
  const frames = ['01d', '01e', '01f'].map(file);
  const hqs = ['017', '018', '019', '01a', '01b'].map(file);
  const tp = arm9.find(DS_TERRAIN_PALETTES);
  const unitRow = arm9.find(DS_UNIT_ROW);
  const armies = arm9.find(DS_ARMY_PALETTE);
  const [flatPx, animPx, tallPx] = sets.normal;
  if (!flatPx || !animPx || !tallPx || !palFiles.normal || frames.some((f) => !f) || hqs.some((f) => !f) || tp < 0 || unitRow < 16 || armies < 0) return null;
  const terrainPal = (code: number) => arm9.u16(tp + code * 2);
  const tallKind = (g: number) => arm9.u8(tp + 0x40 + g * 2);
  const model = (cell: number) => (cell < 480 ? arm9.u16(tp + 0xe0 + cell * 2) & 0x3fff : DS_FLAT_FIRST);

  const hqTiles = hqs.map((h) => h!);
  const { tiles: bgTiles, layout } = mapTiles(flatPx, animPx, tallPx, hqTiles);
  const { flatCount, tallFirst, hqFirst, objFirst } = layout;
  const flatTile = (g: number) => (g - DS_FLAT_FIRST < flatCount ? (g - DS_FLAT_FIRST) * 4 : 0);

  // Blocks per tile code: the flat drawing, or plain ground under a tall one.
  const blocks = new Uint16Array(0x400 * 4);
  const tallOn: Record<number, [number, number]> = {};
  const tallBuildings: Record<string, [number, number]> = {};
  for (let cell = 0; cell < 0x400; cell++) {
    const code = (table[cell] ?? 0) & 0x1f;
    const g = model(cell);
    const ground = g < DS_FLAT_FIRST ? DS_FLAT_FIRST : g;
    const pal = g < DS_FLAT_FIRST ? terrainPal(1) : terrainPal(code);
    const first = flatTile(ground);
    for (let q = 0; q < 4; q++) blocks[cell * 4 + q] = (first + q) | (pal << 12);
    if (g >= DS_FLAT_FIRST) continue;
    const owned = tallKind(g) === 0 && PROPERTY_CODES.has(code);
    if (owned) {
      // Buildings take their owner's colours: the theme draws them by kind (HQs by army).
      const kind = DS_TERRAINS[code];
      if (kind && kind !== 'hq' && !tallBuildings[kind]) tallBuildings[kind] = [tallFirst + g * 8, terrainPal(code)];
    } else if (tallKind(g) !== 2) tallOn[cell] = [tallFirst + g * 8, terrainPal(code)];
  }
  ARMY_ORDER.forEach((army, a) => (tallBuildings[`hq:${army}`] = [hqFirst + a * 8, terrainPal(8)]));
  // Structures by the codes that stand for them (the owner bits give the facing: down, up, left, right).
  const structures: Record<string, [number, number, number, number]> = {};
  const FACING = ['down', 'up', 'left', 'right'];
  const KINDS: Record<number, [string, boolean]> = { 21: ['minicannon', true], 23: ['blackCrystal', false], 26: ['blackCannon', true], 28: ['volcano', false], 29: ['blackObelisk', false] };
  for (let cell = 0; cell < 480; cell++) {
    const code = (table[cell] ?? 0) & 0x1f;
    const k = KINDS[code];
    const g = model(cell);
    if (!k || g >= DS_FLAT_FIRST) continue;
    const key = k[1] ? `${k[0]}:${FACING[(table[cell] ?? 0) >> 5]}` : k[0];
    const obj = OBJECTS.indexOf(g);
    if (!structures[key]) structures[key] = obj >= 0 ? [objFirst + obj * 64, terrainPal(code), 64, 64] : [tallFirst + g * 8, terrainPal(code), 16, 32];
  }
  structures.destroyed = [objFirst + OBJECTS.indexOf(39) * 64, terrainPal(26), 64, 64];

  const palette = (raw: Uint8Array) => u16s(raw, 0, 256).map((c) => c & 0x7fff);
  const landscapes = dryLandscapes(sets.dry, hqTiles, layout, palFiles.desert, palFiles.wasteland, palette);
  const armyPalettes = new Uint16Array(160);
  for (let i = 0; i < 160; i++) armyPalettes[i] = arm9.u16(armies + i * 2) & 0x7fff;

  // Units: 34 32x32 drawings per frame; the texture block of each type, by army style (rows 1-5).
  const rows = unitRow - 16;
  const units: Partial<Record<UnitTypeId, number[]>> = {};
  for (let type = 1; type < UNITS.length; type++) {
    const id = UNITS[type];
    if (id) units[id] = ARMY_ORDER.map((_, a) => arm9.u32(rows + (a + 1) * 108 + type * 4));
  }
  const perFrame = frames[0]!.length / 512;
  const unitTiles = new Uint8Array(perFrame * 3 * 512);
  frames.forEach((f, i) => unitTiles.set(textureImages(f!.subarray(0, perFrame * 512), 32, 32), i * perFrame * 512));

  const learner = new AutotileLearner(table, 0x3ff);
  for (const [ids, w, h] of maps) learner.add(ids.map((c) => c & 0x3ff), w, h);
  const autotile = learner.result();
  // Buildings are drawn by kind and owner over plain ground: their codes all draw the ground.
  for (const k of Object.keys(autotile)) if (PROPERTY_CODES.has(Number(k.split(/[:|]/)[0]))) delete autotile[k];
  for (const c of PROPERTY_CODES) autotile[String(c)] = autotile['1']!;
  return {
    game: 'awds',
    version: ART_VERSION,
    bgTiles,
    blocks,
    // Snow is the snow landscape's palette (Dual Strike's weather leaves the map as it is); no rain palette.
    bgPalettes: palFiles.snow ? [palette(palFiles.normal), palette(palFiles.snow)] : [palette(palFiles.normal)],
    armyPalettes,
    buildings: {},
    unitTiles,
    units,
    frames: [0, perFrame, perFrame * 2],
    autotile,
    tall: tallOn,
    tallBuildings,
    unitSize: 32,
    structures,
    ...(landscapes ? { landscapes } : {}),
  };
}

/** The desert and wasteland grounds: the second texture set, laid out like the first, in their palettes. */
function dryLandscapes(
  [flatPx, animPx, tallPx]: (Uint8Array | null)[],
  hqs: Uint8Array[],
  layout: TileLayout,
  desert: Uint8Array | null,
  wasteland: Uint8Array | null,
  palette: (raw: Uint8Array) => Uint16Array,
): ArtKit['landscapes'] {
  if (!flatPx || !animPx || !tallPx || !desert || !wasteland) return undefined;
  const dry = mapTiles(flatPx, animPx, tallPx, hqs);
  // The kit's tile numbers must point at the same drawings in both sets.
  if (Object.entries(layout).some(([k, v]) => dry.layout[k as keyof TileLayout] !== v)) return undefined;
  return { tiles: dry.tiles, palettes: { desert: palette(desert), wasteland: palette(wasteland) } };
}

/** Dual Strike terrain codes of the buildings (owner colours), and their kinds. */
const DS_TERRAINS: Partial<Record<number, TerrainId>> = { 6: 'city', 8: 'hq', 10: 'airport', 11: 'port', 14: 'base', 17: 'silo', 18: 'siloUsed', 20: 'lab', 22: 'comTower' };
const PROPERTY_CODES = new Set([6, 8, 10, 11, 14, 20, 22]);
