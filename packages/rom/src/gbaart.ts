import { isProperty, type TerrainId, type UnitTypeId } from '@awm/engine';
import { ART_VERSION, ARMY_ORDER, type ArtKit } from './art.js';
import { AutotileLearner } from './autotile.js';
import { lz77, u16le, u16s, type GbaRom } from './bytes.js';
import { TERRAIN_CODE_OF, UNITS } from './gba.js';
import { readAw2Objects, type Aw2Objects } from './gbastructures.js';
import { withWalk } from './gbawalk.js';

/** AW1 and AW2 map graphics (formats in `art.ts` and docs/research/README.md, "Map graphics"). */

/** Army-independent part of the sprite index rows (unit types 3..17 of sub_080261A4's table). */
const SPRITE_ROW = [0, 0, 2, 3, 4, 1, 0, 5, 6, 0, 0, 7, 8, 9, 10].flatMap(u16le);

/** Unit sprite index table: five rows of 25 halfwords (one per army), and the sheet's offset. */
function findUnitSprites(rom: GbaRom): { table: number; sheet: number } | null {
  for (const at of rom.findAll(SPRITE_ROW)) {
    const table = at - 6;
    if (rom.u16(table) !== 0 || rom.u16(table + 0x32 + 6) !== 0 || rom.u16(table + 0x32 + 10) !== 2) continue;
    // sub_080261A4 reads the table; the sheet is returned by `ldr r0,=sheet; bx lr` a few functions before.
    const ref = rom.find([...u16le((table + rom.base) & 0xffff), ...u16le((table + rom.base) >>> 16)]);
    if (ref === -1) continue;
    for (let f = Math.max(0, ref - 0x60) & ~1; f < ref; f += 2) {
      if (rom.u16(f) === 0x4800 && rom.u16(f + 2) === 0x4770) {
        const sheet = rom.ptrAt(f + 4);
        if (sheet !== null) return { table, sheet };
      }
    }
  }
  return null;
}

/**
 * Sprite index per unit type and army from the unit sprite table (`rowAt(army)`: the offset of
 * that army's row of 25 halfwords, by unit type), and the sprites in a frame sheet (the highest
 * index + 1).
 */
function unitSprites(rom: GbaRom, rowAt: (army: number) => number): { units: Partial<Record<UnitTypeId, number[]>>; count: number } {
  const units: Partial<Record<UnitTypeId, number[]>> = {};
  let count = 0;
  for (let type = 1; type < 25; type++) {
    const id = UNITS[type];
    if (!id) continue;
    const row = ARMY_ORDER.map((_, a) => rom.u16(rowAt(a) + type * 2));
    // Index 0 also means "no sprite" (types the game does not have); the Md Tank really is sprite 0.
    if (row.every((n) => n === 0) && id !== 'mdTank') continue;
    units[id] = row;
    count = Math.max(count, ...row);
  }
  return { units, count: count + 1 };
}

/** Map tileset: the LZ77 data a literal pool loads to 0x06008000 (BG char block 2), 768 tiles. */
function findTileset(rom: GbaRom): Uint8Array | null {
  const vram = [0x00, 0x80, 0x00, 0x06];
  for (const at of rom.findAll(vram)) {
    if (at % 4) continue;
    const src = rom.ptrAt(at - 4);
    if (src === null || rom.u8(src) !== 0x10) continue;
    const data = lz77(rom, src, 0x8000);
    if (data && data.length >= 0x300 * 32) return data;
  }
  return null;
}

/** First of the army palettes: five palettes that each start with (25,25,25), white. */
function findArmyPalettes(rom: GbaRom): number | null {
  const head = [0x39, 0x67, 0xff, 0x7f];
  for (const at of rom.findAll(head)) {
    if (at % 2) continue;
    let ok = true;
    for (let i = 1; i < 5 && ok; i++) ok = rom.u16(at + i * 32) === 0x6739 && rom.u16(at + i * 32 + 2) === 0x7fff;
    if (ok) return at;
  }
  return null;
}

/**
 * Reads AW2's map graphics. `table` is the tile id -> terrain table found by
 * `findTileTable`, `maps` the raw tile ids of every map (to learn the autotiling).
 * Null when something is missing (another game, or a hack that moved things beyond recognition).
 */
export function readAw2Art(rom: GbaRom, table: Uint8Array, maps: [Uint16Array, number, number][]): ArtKit | null {
  const tableAt = rom.find(table);
  const bgTiles = findTileset(rom);
  const sprites = findUnitSprites(rom);
  const armies = findArmyPalettes(rom);
  if (tableAt < 0x2300 || !bgTiles || !sprites || armies === null) return null;
  const blocksAt = tableAt - 0x2000;
  const blocks = new Uint16Array(0x400 * 4);
  for (let i = 0; i < blocks.length; i++) blocks[i] = rom.u16(blocksAt + i * 2);
  // The plain block (id 1) must point into the tileset.
  if ((blocks[4]! & 0x3ff) >= 0x300) return null;
  const pal = (at: number, n: number) => u16s(rom.bytes, at, n);
  // Clear, rain and snow follow each other before the blocks; the kit keeps clear, snow, rain.
  const bgPalettes = [pal(blocksAt - 0x300, 128), pal(blocksAt - 0x100, 128), pal(blocksAt - 0x200, 128)];

  const { units, count } = unitSprites(rom, (a) => sprites.table + a * 0x32);
  const frames = [0, count, count * 2];
  const unitTiles = rom.bytes.slice(sprites.sheet, sprites.sheet + frames.length * count * 4 * 32);

  const learner = new AutotileLearner(table);
  for (const [ids, w, h] of maps) learner.add(ids, w, h);
  const armyPalettes = pal(armies, 160);
  const objects = readAw2Objects(rom);
  const built = objects && withProperties(bgTiles, bgPalettes, objects);
  const drawing = learner.result(blocks, bgTiles, bgPalettes[0]!);
  return withWalk(rom, {
    game: 'aw2',
    version: ART_VERSION,
    bgTiles: built?.tiles ?? bgTiles,
    bgPalettes: built?.palettes ?? bgPalettes,
    armyPalettes,
    buildings: {},
    ...(built ? { tallBuildings: built.tallBuildings, tallSnow: built.tallSnow } : {}),
    unitTiles,
    units,
    frames,
    ...drawing,
    ...(objects ? { structures: objects.structures, structureSheet: objects.structureSheet } : {}),
  });
}

/**
 * AW2 draws every property (HQs, bases, cities, airports, ports, labs, silos) as a 16x32 OBJ sprite
 * over plain ground, in its owner's colours (the tiles 0x280.. of the map tileset are not what the
 * game draws: the lab read from there was the HQ's lower half). The kit lays them out like AW1's
 * buildings: the sprites after the map tiles (clear, then the snowy ones the game takes on snow
 * maps, `tallSnow` apart), their palette rows (neutral, then the five armies) after the terrain's,
 * `tallBuildings` pointing at them. Without the sprites, the tileset and palettes stay as they are.
 */
function withProperties(bgTiles: Uint8Array, bgPalettes: Uint16Array[], objects: Aw2Objects): { tiles: Uint8Array; palettes: Uint16Array[]; tallBuildings: Record<string, [number, number]>; tallSnow: number } {
  const { clear, snow } = objects.properties;
  const sprites = [...clear, ...snow].map(([, sprite]) => sprite);
  const tiles = new Uint8Array(bgTiles.length + sprites.reduce((n, sprite) => n + sprite.length, 0));
  tiles.set(bgTiles);
  const tallBuildings: Record<string, [number, number]> = {};
  let at = bgTiles.length;
  for (const [kind, sprite] of [...clear, ...snow]) {
    tiles.set(sprite, at);
    // The snowy ones repeat the clear ones' kinds: only the first of each is a key.
    tallBuildings[kind] ??= [at >> 5, 8];
    at += sprite.length;
  }
  const tallSnow = (at - bgTiles.length) >> 6;
  const palettes = bgPalettes.map((p) => Uint16Array.from([...p, ...objects.propertyPalettes]));
  return { tiles, palettes, tallBuildings, tallSnow };
}

/** AW1 unit sprite rows, unit types 3..24: the same for every army (only infantry and mech differ). */
const AW1_SPRITE_ROW = [0, 0, 1, 2, 3, 0, 0, 4, 5, 0, 0, 6, 7, 8, 9, 0, 10, 11, 12, 13, 14, 15].flatMap(u16le);

/**
 * Reads AW1's map graphics (see `readAw2Art`). Everything is found by content or
 * through the literal pools that point at it:
 * - unit sprite table: six rows of 25 halfwords (row 0 empty, then one per army),
 *   followed in a literal pool by the first of the three frame sheets (26 sprites each,
 *   copied one after the other to 0x06003EC0 by func 0x0801FA68);
 * - blocks (0x400 x 4 entries, quarters top left, bottom left, top right, bottom right)
 *   after 0x02014340 in a literal pool (0x0802155C);
 * - weather palettes: table of (pointer, flags) pairs, clear then snow then rain 0x100 apart;
 * - army palettes: ten palettes (five armies, then dimmed) starting with 0x6739 | 0x8000, white.
 */
export function readAw1Art(rom: GbaRom, table: Uint8Array, maps: [Uint16Array, number, number][]): ArtKit | null {
  const bgTiles = findTileset(rom);
  if (!bgTiles) return null;
  let spriteTable = -1;
  for (const at of rom.findAll(AW1_SPRITE_ROW)) {
    const t = at - 0x32 - 6;
    if (t >= 0 && rom.u16(t) === 0 && rom.u16(t + 0x32 * 2 + 2) === 18 && rom.u16(t + 0x32 + 4) === 17) {
      spriteTable = t;
      break;
    }
  }
  if (spriteTable < 0) return null;
  const sheet = poolNext(rom, spriteTable + rom.base);
  // Several pools hold 0x02014340: the blocks are the one whose entries all point into the tileset.
  const blocksAt = poolNext(rom, 0x02014340, (p) => {
    for (let i = 0; i < 0x1000; i++) if ((rom.u16(p + i * 2) & 0x3ff) >= 0x300) return false;
    return true;
  });
  let clear = -1;
  for (const at of rom.findAll([0x81, 0, 0, 0])) {
    const p = at >= 4 && at % 4 === 0 ? rom.ptrAt(at - 4) : null;
    if (p !== null && rom.ptrAt(at + 4) === p + 0x100 && rom.ptrAt(at + 12) === p + 0x200) {
      clear = p;
      break;
    }
  }
  const armies = rom.find([0x39, 0xe7, 0xff, 0x7f]);
  if (sheet === null || blocksAt === null || clear < 0 || armies < 0 || armies % 2) return null;
  const blocks = new Uint16Array(0x400 * 4);
  for (let i = 0; i < 0x400; i++) {
    // Stored top left, bottom left, top right, bottom right; the kit keeps rows.
    const q = [0, 2, 1, 3].map((k) => rom.u16(blocksAt + (i * 4 + k) * 2));
    blocks.set(q, i * 4);
  }
  if ((blocks[4]! & 0x3ff) >= 0x300) return null;
  // AW1's colours have bit 15 set: dropped.
  const pal = (at: number, n: number) => u16s(rom.bytes, at, n).map((c) => c & 0x7fff);
  const { units, count } = unitSprites(rom, (a) => spriteTable + (a + 1) * 0x32);
  const frames = [0, count, count * 2];
  const learner = new AutotileLearner(table);
  for (const [ids, w, h] of maps) learner.add(ids, w, h);
  const bgPalettes = [pal(clear, 128), pal(clear + 0x100, 128), pal(clear + 0x200, 128)];
  const drawing = learner.result(blocks, bgTiles, bgPalettes[0]!);
  const { autotile } = drawing;
  const found = readAw1Buildings(rom);
  let tiles = bgTiles;
  let tallBuildings: Record<string, [number, number]> | undefined;
  if (found) {
    // The drawings follow the map tiles (clear, then snow), their palettes the terrain's (8: neutral, 9..: armies).
    const first = bgTiles.length >> 5;
    tiles = new Uint8Array(bgTiles.length + found.tiles.length);
    tiles.set(bgTiles);
    tiles.set(found.tiles, bgTiles.length);
    bgPalettes.forEach((p, w) => {
      bgPalettes[w] = new Uint16Array(128 + found.palettes.length);
      bgPalettes[w]!.set(p);
      bgPalettes[w]!.set(found.palettes, 128);
    });
    tallBuildings = {};
    for (const [k, t] of Object.entries(AW1_BUILDING_TILES)) tallBuildings[k] = [first + t, 8];
  } else {
    // Without the drawings, the property blocks' mark goes: the built-in badge goes over a plain instead.
    const props = new Set(Object.entries(TERRAIN_CODE_OF).filter(([t]) => isProperty(t as TerrainId)).map(([, c]) => String(c)));
    for (const k of Object.keys(autotile)) if (props.has(k.split(/[:|]/)[0]!)) delete autotile[k];
    for (const c of props) autotile[c] = autotile['1']!;
  }
  return withWalk(rom, {
    game: 'aw1',
    version: ART_VERSION,
    bgTiles: tiles,
    bgPalettes,
    armyPalettes: pal(armies, 160),
    buildings: {},
    ...(tallBuildings && found ? { tallBuildings, tallSnow: found.snow } : {}),
    unitTiles: rom.bytes.slice(sheet, sheet + frames.length * count * 4 * 32),
    units,
    frames,
    ...drawing,
  });
}

/**
 * AW1's buildings are 16x32 OBJ sprites standing on their tile (func 0x080222FC, templates at
 * 0x08285DEC: tile offsets below, OBJ palette 8 + owner slot). Their 112 tiles (2x4 per drawing,
 * in rows) are copied to 0x060106C0 by func 0x08035248, which takes the snow ones 0xE00 bytes
 * further. Owned bases smoke, neutral ones do not.
 */
const AW1_BUILDING_TILES: Record<string, number> = {
  'hq:orangeStar': 0x00,
  'hq:blueMoon': 0x08,
  'hq:greenEarth': 0x10,
  'hq:yellowComet': 0x18,
  'hq:blackHole': 0x20,
  city: 0x28,
  airport: 0x30,
  port: 0x38,
  'base:neutral': 0x60,
  base: 0x68,
};

/** AW1's building drawings (clear then snow tiles) and their palettes (neutral, then `ARMY_ORDER`). */
function readAw1Buildings(rom: GbaRom): { tiles: Uint8Array; snow: number; palettes: Uint16Array } | null {
  // func 0x08035248's pool: the sheet, then its place in OBJ VRAM.
  const vram = [0xc0, 0x06, 0x01, 0x06];
  let sheet = -1;
  for (const at of rom.findAll(vram)) {
    const p = at % 4 === 0 ? rom.ptrAt(at - 4) : null;
    if (p !== null && p + 0x1c00 <= rom.size) {
      sheet = p;
      break;
    }
  }
  // Six palettes (neutral, then the five armies) sharing colours 8..11.
  const mid = [0xca, 0x0d, 0x53, 0xe6, 0xff, 0x7f, 0x6c, 0xca];
  let pals = -1;
  for (const at of rom.findAll(mid)) {
    const p = at - 16;
    if (p % 2 || p < 0) continue;
    let ok = true;
    for (let i = 1; i < 6 && ok; i++) ok = rom.u16(p + i * 32 + 16) === 0xdca && rom.u16(p + i * 32 + 22) === 0xca6c;
    if (ok && rom.u16(p) === rom.u16(p + 32)) {
      pals = p;
      break;
    }
  }
  if (sheet < 0 || pals < 0) return null;
  const palettes = new Uint16Array(6 * 16);
  for (let i = 0; i < palettes.length; i++) palettes[i] = rom.u16(pals + i * 2) & 0x7fff;
  return { tiles: rom.bytes.slice(sheet, sheet + 0x1c00), snow: 0x70, palettes };
}

/** In a literal pool, the first ROM pointer following the word `value` that passes `ok` (offset in the ROM), or null. */
function poolNext(rom: GbaRom, value: number, ok: (p: number) => boolean = () => true): number | null {
  const word = [...u16le(value & 0xffff), ...u16le(value >>> 16)];
  for (const at of rom.findAll(word)) {
    if (at % 4) continue;
    const p = rom.ptrAt(at + 4);
    if (p !== null && p + 0x2000 <= rom.size && ok(p)) return p;
  }
  return null;
}
