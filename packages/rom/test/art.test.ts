import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ARMY_ORDER, blockPixels, GbaRom, readRom, spritePixels, tallPixels, terrainBlocks, armyPalette, undrawnTerrains, walkPixels } from '../src/index.js';
import { decodeDsTiles, readDs } from '../src/ds.js';
import { isGrandBoltMap } from '../src/dsgrandbolt.js';
import { lz77File, NdsRom } from '../src/nds.js';
import { readAw1 } from '../src/aw1.js';
import { readAw2 } from '../src/aw2.js';
import { decodeTiles, findTileTable } from '../src/gba.js';

// Needs the working ROM in roms/ (ignored by git); only shapes are checked, never contents.
const path = fileURLToPath(new URL('../../../roms/AdvanceWars2.gba', import.meta.url));
const has = existsSync(path);

describe.skipIf(!has)('AW2 map graphics', () => {
  const bytes = has ? new Uint8Array(readFileSync(path)) : new Uint8Array();
  const art = has ? readRom(bytes).art : undefined;

  it('finds the tileset, blocks, palettes and sprites', () => {
    expect(art).toBeDefined();
    const a = art!;
    expect(a.bgTiles.length).toBeGreaterThanOrEqual(0x300 * 32);
    expect(a.blocks.length).toBeGreaterThanOrEqual(0x400 * 4);
    // Terrain palettes, then the HQs' (neutral and the five armies).
    expect(a.bgPalettes.map((p) => p.length)).toEqual([224, 224, 224]);
    expect(a.armyPalettes.length).toBe(160);
    expect(Object.keys(a.units).length).toBe(19);
    expect(a.meteor?.tiles.length).toBe(2048);
    for (const row of Object.values(a.units)) for (const n of row!) expect(n).toBeLessThan(a.frames[1]!);
    expect(a.unitTiles.length).toBe(a.frames[1]! * 3 * 128);
    const opaque = (px: Uint8ClampedArray) => px.filter((_, i) => i % 4 === 3 && px[i] === 255).length;
    expect(opaque(blockPixels(a, 1))).toBe(256);
    expect(undrawnTerrains(a).size).toBe(0);
    expect(opaque(spritePixels(a, a.units.tank![0]!, armyPalette(a, 0)))).toBeGreaterThan(60);
    expect(opaque(tallPixels(a, a.tallBuildings!.city![0], a.tallBuildings!.city![1]))).toBeGreaterThan(60);
  });

  it('reads the structures, which the game draws as sprites over plain ground', () => {
    const a = art!;
    const sheet = a.structureSheet!;
    const keys = ['laser', 'minicannon:down', 'minicannon:up', 'minicannon:left', 'minicannon:right', 'blackCannon:down', 'blackCannon:up', 'blackCannon:left', 'blackCannon:right', 'deathray', 'factory', 'volcano', 'destroyed'];
    expect(Object.keys(a.structures ?? {}).sort()).toEqual(keys.sort());
    // Black Hole's colours, the row without Black Hole, the volcano's.
    expect(sheet.palette.length).toBe(48);
    const opaque = (px: Uint8ClampedArray) => px.filter((_, i) => i % 4 === 3 && px[i] === 255).length;
    const sizes: Record<string, [number, number]> = { laser: [16, 32], 'minicannon:up': [16, 32], 'blackCannon:down': [48, 48], deathray: [48, 48], destroyed: [48, 48], factory: [48, 64], volcano: [64, 64] };
    for (const [key, [first, row, w, h]] of Object.entries(a.structures!)) {
      if (sizes[key]) expect([w, h], key).toEqual(sizes[key]);
      expect((first + (w * h) / 64) * 32, key).toBeLessThanOrEqual(sheet.tiles.length);
      // Each drawing fills most of its box; the 16x32 ones only the bottom half and a bit.
      expect(opaque(tallPixels(a, first, row, w, h, sheet)), key).toBeGreaterThan((w * h) / (h === 32 ? 4 : 2));
    }
    // The map's own cells under them stay plain blocks.
    expect(undrawnTerrains(a).has('structure')).toBe(false);
  });

  it('draws the HQs and every other property from the 16x32 sprites the game lays over plain ground, not from the map tileset\'s tiles 0x280..', () => {
    const a = art!;
    // Tiles 0x280.. of the map tileset are neither the properties' drawings nor the HQs': the lab read from there was the HQ's lower half, the HQs the laser's.
    expect(a.buildings).toEqual({});
    const kinds = ['airport', 'base', 'city', 'lab', 'port', 'silo', 'siloUsed', ...ARMY_ORDER.map((army) => `hq:${army}`)];
    expect(Object.keys(a.tallBuildings ?? {}).sort()).toEqual(kinds.sort());
    const tile = (n: number) => a.bgTiles.subarray(n * 32, n * 32 + 32).join();
    const structureTiles = new Set<string>();
    for (let t = 0; t < a.structureSheet!.tiles.length; t += 32) structureTiles.add(a.structureSheet!.tiles.subarray(t, t + 32).join());
    const opaque = (px: Uint8ClampedArray) => px.filter((_, i) => i % 4 === 3 && px[i] === 255).length;
    const seen = new Set<string>();
    for (const [kind, [first, row]] of Object.entries(a.tallBuildings!)) {
      const drawing = Array.from({ length: 8 }, (_, k) => tile(first + k));
      // No drawing tile (a 16x32 drawing, in rows of two; the empty ones apart) is a structure's, and no two kinds share a drawing.
      for (const t of drawing) expect(structureTiles.has(t) && t.split(',').some((v) => v !== '0'), kind).toBe(false);
      seen.add(drawing.join('|'));
      // Palette rows: neutral, then the five armies (owner -1 .. 4).
      for (let owner = -1; owner < 5; owner++) expect(opaque(tallPixels(a, first, row + owner + 1)), `${kind} owned by ${owner}`).toBeGreaterThan(150);
    }
    expect(seen.size).toBe(kinds.length);
    // The lab is its own drawing, reaching into the cell above: not the lower half of the HQ it used to copy.
    const [lab] = a.tallBuildings!.lab!;
    const hqLower = new Set(ARMY_ORDER.flatMap((army) => Array.from({ length: 4 }, (_, k) => tile(a.tallBuildings![`hq:${army}`]![0] + 4 + k))));
    for (let k = 4; k < 8; k++) expect(hqLower.has(tile(lab + k)), `lab tile ${k}`).toBe(false);
    expect(opaque(tallPixels(a, lab, 1).subarray(0, 16 * 16 * 4))).toBeGreaterThan(20);
    // The palette rows of the drawings, after the terrain's: neutral, then the five armies.
    expect(a.bgPalettes.map((p) => p.length)).toEqual([224, 224, 224]);
  });

  it('reads the clear sprites and the snowy ones the game swaps in on snow maps (func 0x0803F5E4, US addresses)', () => {
    const a = art!;
    const at = (offset: number) => Array.from(bytes.subarray(offset, offset + 32 * 8)).join();
    const drawing = (first: number) => Array.from(a.bgTiles.subarray(first * 32, (first + 8) * 32)).join();
    // Tile 72 of the first object set (0x080CFFC4) is the lab's sprite (template 0x0849F9A8), tile 8 the airport's; the HQs follow the second set.
    expect(drawing(a.tallBuildings!.lab![0])).toBe(at(0xcffc4 + 72 * 32));
    expect(drawing(a.tallBuildings!.airport![0])).toBe(at(0xcffc4 + 8 * 32));
    expect(drawing(a.tallBuildings!['hq:orangeStar']![0])).toBe(at(0xd16c4));
    expect(drawing(a.tallBuildings!['hq:blackHole']![0])).toBe(at(0xd16c4 + 4 * 0x100));
    // The second set (0x080D0B44) and its HQs (0x080D1BC4) are the snowy ones, a fixed number of tiles after each clear drawing.
    expect(a.tallSnow).toBeGreaterThan(0);
    expect(drawing(a.tallBuildings!.lab![0] + a.tallSnow!)).toBe(at(0xd0b44 + 72 * 32));
    expect(drawing(a.tallBuildings!['hq:orangeStar']![0] + a.tallSnow!)).toBe(at(0xd1bc4));
    expect(drawing(a.tallBuildings!.city![0] + a.tallSnow!)).not.toBe(drawing(a.tallBuildings!.city![0]));
    // OBJ palettes 8.. come from the table at 0x080D3EE4 by army (func 0x0803F80C): neutral, then Orange Star .. Black Hole, shared by every weather.
    const rows = Array.from({ length: 96 }, (_, i) => bytes[0xd3ee4 + i * 2]! | (bytes[0xd3ee4 + i * 2 + 1]! << 8));
    for (const p of a.bgPalettes) expect(Array.from(p.subarray(128, 224))).toEqual(rows);
  });

  it('draws each map terrain with blocks of the same terrain', () => {
    const rom = new GbaRom(bytes);
    const table = findTileTable(rom)!;
    let same = 0;
    let total = 0;
    readAw2(rom, table, (ids, w, h) => {
      const { tiles } = decodeTiles(ids, w, table, 4);
      const drawn = terrainBlocks(art!, w, h, (i) => tiles[i]!.terrain);
      for (let i = 0; i < ids.length; i++) {
        const code = table[ids[i]!]! & 0x1f;
        if (code >= 21) continue;
        expect(table[drawn[i]!]! & 0x1f, `tile ${i}`).toBe(code);
        total++;
        if (drawn[i] === ids[i]) same++;
      }
    });
    // Most cells get exactly the block the game's own map uses.
    expect(same / total).toBeGreaterThan(0.9);
  });
});

const path1 = fileURLToPath(new URL('../../../roms/AdvanceWars1.gba', import.meta.url));
const has1 = existsSync(path1);

describe.skipIf(!has1)('AW1 map graphics', () => {
  it('finds the tileset, blocks, palettes, unit sprites and the 16x32 buildings', () => {
    const bytes = new Uint8Array(readFileSync(path1));
    const a = readRom(bytes).art!;
    expect(a.game).toBe('aw1');
    expect(a.blocks.length).toBeGreaterThanOrEqual(0x400 * 4);
    // Terrain palettes, then the buildings' (neutral and the five armies).
    expect(a.bgPalettes.map((p) => p.length)).toEqual([224, 224, 224]);
    expect(a.armyPalettes.length).toBe(160);
    expect(a.buildings).toEqual({});
    // 768 map tiles, then 112 building tiles in clear weather and 112 in snow.
    expect(a.bgTiles.length).toBe((768 + 224) * 32);
    expect(a.tallSnow).toBe(112);
    expect(a.tallBuildings).toMatchObject({ city: [768 + 0x28, 8], base: [768 + 0x68, 8], 'base:neutral': [768 + 0x60, 8], 'hq:blackHole': [768 + 0x20, 8] });
    for (const [first, pal] of Object.values(a.tallBuildings!)) {
      const px = tallPixels(a, first, pal + 1);
      expect(px.filter((_, i) => i % 4 === 3 && px[i] === 255).length).toBeGreaterThan(150);
    }
    // 18 AW1 units, 26 drawings per frame (16 vehicles, infantry and mech of each army).
    expect(Object.keys(a.units).length).toBe(18);
    expect(a.frames).toEqual([0, 26, 52]);
    expect(a.units.infantry).toEqual([16, 18, 20, 22, 24]);
    expect(a.unitTiles.length).toBe(26 * 3 * 128);
    const opaque = (px: Uint8ClampedArray) => px.filter((_, i) => i % 4 === 3 && px[i] === 255).length;
    expect(opaque(blockPixels(a, 1))).toBe(256);
    expect(opaque(spritePixels(a, a.units.tank![0]!, armyPalette(a, 0)))).toBeGreaterThan(60);
    // Most cells of the game's maps get exactly the block the game uses.
    const rom = new GbaRom(bytes);
    const table = findTileTable(rom)!;
    let same = 0;
    let total = 0;
    readAw1(rom, table, (ids, w, h) => {
      const { tiles } = decodeTiles(ids, w, table, 4);
      const drawn = terrainBlocks(a, w, h, (i) => tiles[i]!.terrain);
      for (let i = 0; i < ids.length; i++) {
        if ((table[ids[i]!]! & 0x1f) >= 21) continue;
        total++;
        if (drawn[i] === ids[i]) same++;
      }
    });
    expect(same / total).toBeGreaterThan(0.9);
    // AW1 has no pipes, silos, labs or Black Hole structures: the client draws them itself instead of a plain.
    expect([...undrawnTerrains(a)].sort()).toEqual(['lab', 'pipe', 'pipeSeam', 'silo', 'siloUsed', 'structure']);
  });
});

const path3 = fileURLToPath(new URL('../../../roms/AdvanceWars3.nds', import.meta.url));
const has3 = existsSync(path3);

describe.skipIf(!has3)('Dual Strike map graphics', () => {
  const bytes = has3 ? new Uint8Array(readFileSync(path3)) : new Uint8Array();
  const art = has3 ? readRom(bytes).art : undefined;
  const alpha = (px: Uint8ClampedArray) => px.filter((_, i) => i % 4 === 3 && px[i]! > 0).length;

  it('finds the textures, palettes and every unit (32x32)', () => {
    expect(art?.game).toBe('awds');
    const a = art!;
    expect(a.unitSize).toBe(32);
    expect(a.blocks.length).toBeGreaterThanOrEqual(0x400 * 4);
    expect(Object.keys(a.units).length).toBe(26);
    for (const row of Object.values(a.units)) for (const n of row!) expect(n).toBeLessThan(a.frames[1]!);
    expect(alpha(spritePixels(a, a.units.megatank![0]!, armyPalette(a, 0)))).toBeGreaterThan(200);
    // Mountains stand on their tile; every army has its HQ, cities their drawing.
    expect(Object.keys(a.tall!).length).toBeGreaterThan(5);
    expect(alpha(tallPixels(a, a.tallBuildings!['hq:blueMoon']![0], a.tallBuildings!['hq:blueMoon']![1] + 2))).toBeGreaterThan(150);
    expect(a.tallBuildings!.city).toBeDefined();
    expect(undrawnTerrains(a).size).toBe(0);
  });

  it('lays the structures on their footprint: no empty tile row under a drawing (the 3x3 ones stood a tile too high)', () => {
    /** Empty lines under a drawing. */
    const below = ([first, row, w, h]: [number, number, number, number]) => {
      const px = tallPixels(art!, first, row, w, h);
      let y = h - 1;
      while (y >= 0 && alpha(px.subarray(y * w * 4, (y + 1) * w * 4)) === 0) y--;
      return h - 1 - y;
    };
    for (const [key, drawing] of Object.entries(art!.structures!)) expect(below(drawing), key).toBeLessThan(4);
    expect(art!.structures!['blackCannon:left']!.slice(2)).toEqual([64, 48]);
    expect(art!.structures!.volcano!.slice(2)).toEqual([64, 64]);
  });

  it('has the snow landscape palette for the snow, and the desert and wasteland grounds', () => {
    const a = art!;
    // The kit used to hold the clear palette three times: Olaf's Blizzard left the map green.
    expect(a.bgPalettes.length).toBe(2);
    const [clear, snow] = a.bgPalettes as [Uint16Array, Uint16Array];
    const light = (p: Uint16Array) => [...p.subarray(0, 112)].reduce((s, c) => s + (c & 31) + ((c >> 5) & 31) + ((c >> 10) & 31), 0);
    expect(light(snow)).toBeGreaterThan(light(clear) * 1.2);
    // The buildings' rows (6: neutral, 7-11: the armies) keep their colours, but for the ground around them (1-3).
    const walls = (p: Uint16Array) => [6, 7, 8, 9, 10, 11].flatMap((row) => [...p.subarray(row * 16 + 4, row * 16 + 16)]);
    expect(walls(snow)).toEqual(walls(clear));
    const dry = a.landscapes!;
    expect(dry.tiles.length).toBe(a.bgTiles.length);
    expect(dry.tiles).not.toEqual(a.bgTiles);
    expect(dry.palettes.desert).not.toEqual(dry.palettes.wasteland);
    // A mountain stands drawn in every look.
    const [first, pal] = Object.values(a.tall!)[0]!;
    for (const look of [{ tiles: a.bgTiles, palette: snow }, { tiles: dry.tiles, palette: dry.palettes.desert! }]) expect(alpha(tallPixels(a, first, pal, 16, 32, look))).toBeGreaterThan(100);
  });

  it('reads the Grand Bolt as its map lays it: ground of its own, three weak points, a quarter drawn four times', () => {
    const bolt = art!.grandBolt!;
    const drawn = [...bolt.cells].filter((c) => c >= 0);
    expect([bolt.width, bolt.cells.length / bolt.width]).toEqual([19, 12]);
    // The picture leaves its corners to the desert: 180 of its 228 tiles, each with a drawing, then a destroyed weak point's.
    expect(drawn.length).toBe(180);
    expect(new Set(drawn).size).toBe(drawn.length);
    expect(bolt.tiles.length).toBe((drawn.length + 1) * 128);
    expect(bolt.destroyed).toBe(drawn.length * 4);
    expect(bolt.palette.length).toBe(16);
    // The weak points stand where the mission has them (the Bolt fills the top of its map).
    const mission = readRom(bytes).missions.find((m) => m.map.structures?.some((st) => st.type === 'gboltWeakPoint'))!;
    expect(bolt.weakPoints).toEqual(mission.map.structures!.filter((st) => st.type === 'gboltWeakPoint').map((st) => [st.x, st.y]));
    // Each of its tiles is a structure's ground in the mission, and no other tile is.
    const body = mission.map.tiles.flatMap((t, i) => (t.terrain === 'structure' ? [i] : []));
    expect(body).toEqual([...bolt.cells].flatMap((c, k) => (c >= 0 ? [Math.floor(k / bolt.width) * mission.map.width + (k % bolt.width)] : [])));
    // Every drawing covers its tile; across the rows the Bolt fills, the left half mirrors the right one.
    const look = { tiles: bolt.tiles, palette: bolt.palette };
    const pixels = (x: number, y: number) => tallPixels(art!, bolt.cells[y * bolt.width + x]!, 0, 16, 16, look);
    const mirrored = (px: Uint8ClampedArray) => px.map((_, i) => px[(i - (i % 64)) + (15 - ((i % 64) >> 2)) * 4 + (i % 4)]!);
    for (let y = 0; y < 12; y++) {
      for (let x = 0; x < 9; x++) {
        if (bolt.cells[y * bolt.width + x]! < 0) continue;
        expect(alpha(pixels(x, y)), `${x},${y}`).toBe(256);
        if (y >= 3 && y <= 8) expect(pixels(18 - x, y), `${x},${y}`).toEqual(mirrored(pixels(x, y)));
      }
    }
    // A destroyed weak point is drawn as the body: not as a live one.
    expect(tallPixels(art!, bolt.destroyed, 0, 16, 16, look)).not.toEqual(pixels(9, 11));
  });

  it('finds the walking drawings: left, right (left mirrored), down and up for every unit but the Oozium', () => {
    const walk = art!.walk!;
    expect(walk.size).toBe(64);
    const frames = walk.tiles.length / (64 * 32);
    expect(Object.keys(walk.units).sort()).toEqual(Object.keys(art!.units).filter((t) => t !== 'oozium').sort());
    for (const [type, cycles] of Object.entries(walk.cycles)) {
      expect(cycles!.length).toBe(4);
      const firsts = walk.units[type as keyof typeof walk.units]!;
      for (const [heading, steps] of cycles!.entries()) {
        expect(steps.length).toBeGreaterThan(1);
        for (const [f, mirrored, ticks] of steps) {
          expect(mirrored).toBe(heading === 1);
          expect(ticks).toBeGreaterThan(0);
          for (const first of firsts) expect(first + f).toBeLessThan(frames);
        }
      }
    }
    // Infantry differ by army; a tank is the same drawing in every army's colours.
    expect(new Set(walk.units.infantry).size).toBe(5);
    expect(new Set(walk.units.tank).size).toBe(1);
    const left = walkPixels(walk, walk.units.tank![0]!, armyPalette(art!, 0), false);
    const right = walkPixels(walk, walk.units.tank![0]!, armyPalette(art!, 0), true);
    expect(alpha(left)).toBeGreaterThan(300);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) expect(right[(y * 64 + x) * 4 + 3]).toBe(left[(y * 64 + 63 - x) * 4 + 3]);
  });

  it('draws each map terrain with blocks of the same terrain', () => {
    const nds = new NdsRom(bytes);
    const table = lz77File(nds.file('bmap/003')!)!;
    let same = 0;
    let total = 0;
    readDs(nds, table, (raw, w, h) => {
      const ids = raw.map((c) => c & 0x3ff);
      const { tiles } = decodeDsTiles(ids, w, table, 4);
      const drawn = terrainBlocks(art!, w, h, (i) => tiles[i]!.terrain);
      for (let i = 0; i < ids.length; i++) {
        const code = table[ids[i]!]! & 0x1f;
        if (code >= 21 || code === 9 || [6, 8, 10, 11, 14, 20].includes(code)) continue;
        total++;
        if (drawn[i] === ids[i]) same++;
      }
    });
    expect(same / total).toBeGreaterThan(0.85);
  });

  it('learns its blocks from each map read with its own table: the Grand Bolt teaches no river, sea or shoal', () => {
    // Read with the others' table, the Bolt's two maps are seas, rivers and shoals side by side as nothing is in the game:
    // 67 rules picked a block the game never lays on that terrain (a river among rivers drawn as a bend).
    const nds = new NdsRom(bytes);
    const table = lz77File(nds.file('bmap/003')!)!;
    const boltTable = lz77File(nds.file('bmap/002')!)!;
    const codeOf = (key: string) => Number(key.split(/[:|]/)[0]);
    const laid = new Set<string>();
    const boltMaps: [number, number][] = [];
    readDs(nds, table, (raw, w, h) => {
      const ids = raw.map((c) => c & 0x3ff);
      const own = isGrandBoltMap(ids, boltTable) ? boltTable : table;
      for (const id of ids) laid.add(`${own[id]! & 0x1f}:${id}`);
      if (own !== boltTable) return;
      // Around its Bolt, the map is drawn as the game lays it.
      const { tiles } = decodeDsTiles(ids, w, own, 4);
      const drawn = terrainBlocks(art!, w, h, (i) => tiles[i]!.terrain);
      const ground = [...ids.keys()].filter((i) => [1, 2, 3, 4, 5, 7, 12, 13, 15, 16].includes(own[ids[i]!]! & 0x1f));
      boltMaps.push([ground.filter((i) => drawn[i] === ids[i]).length, ground.length]);
    });
    expect(boltMaps.length).toBe(2);
    for (const [same, total] of boltMaps) expect(same).toBe(total);
    // Buildings all take the plain's block; the Bolt's own codes (24, 27) and the empty code 0 have no rule.
    const rules = Object.entries(art!.autotile).filter(([key]) => ![6, 8, 10, 11, 14, 20, 22].includes(codeOf(key)));
    expect(rules.filter(([key, id]) => !laid.has(`${codeOf(key)}:${id}`)).map(([key]) => key)).toEqual([]);
    expect(rules.filter(([key]) => [0, 24, 27].includes(codeOf(key)))).toEqual([]);
  });
});
