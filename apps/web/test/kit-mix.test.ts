import { describe, expect, it } from 'vitest';
import type { GameState, StructureState, TerrainId } from '@awm/engine';
import { undrawnTerrains, type ArtKit, type GrandBoltArt } from '@awm/rom';
import { buildingArt, firstDrawing, grandBoltTiles, sheetRow, sheetShadows, structureArt, withoutPlain, withoutSand } from '../src/render/kit-mix.js';
import { lookShadows } from '../src/render/map-look.js';
import { romTheme } from '../src/render/rom-theme.js';

const kit = (over: Partial<ArtKit>): ArtKit => ({
  game: 'aw2',
  version: 4,
  bgTiles: new Uint8Array(32),
  blocks: new Uint16Array(4),
  bgPalettes: [new Uint16Array(16)],
  armyPalettes: new Uint16Array(160),
  buildings: {},
  unitTiles: new Uint8Array(0),
  units: {},
  frames: [0, 0, 0],
  autotile: { '1': 0 },
  ...over,
});

/** The three games' kits as their ROMs give them: what each has a drawing of. */
const aw1 = kit({ game: 'aw1', tallSnow: 100, tallBuildings: { 'hq:orangeStar': [10, 0], city: [20, 1], 'base:neutral': [30, 1], base: [32, 1] } });
const aw2 = kit({
  // Every property stands up (16x32 sprites, one HQ per army), clear then snowy.
  tallBuildings: { 'hq:orangeStar': [100, 8], 'hq:blueMoon': [108, 8], 'hq:blackHole': [132, 8], city: [140, 8], lab: [148, 8], silo: [156, 8], siloUsed: [164, 8] },
  tallSnow: 100,
  autotile: { '1': 0, '15': 7, '16': 8, '9': 9 },
  structures: { laser: [0, 0, 16, 32], 'minicannon:down': [8, 0, 16, 32], 'blackCannon:up': [16, 0, 48, 48], deathray: [52, 0, 48, 48], factory: [88, 0, 48, 64], destroyed: [136, 0, 48, 48] },
  // Colour 11 of the first two rows: the sprites' painted shadow.
  structureSheet: { tiles: new Uint8Array(32), palette: Uint16Array.from({ length: 48 }, (_, i) => (i === 11 ? 0x4f30 : i === 27 ? 0x4a0d : 0)) },
});
const awds = kit({
  game: 'awds',
  tallBuildings: { comTower: [40, 2], city: [42, 2], lab: [44, 2], 'hq:orangeStar': [46, 0] },
  structures: { 'minicannon:down': [50, 3, 16, 32], 'blackCannon:up': [60, 3, 48, 64], blackCrystal: [70, 3, 16, 32], destroyed: [80, 3, 48, 48] },
});

describe('what each ROM draws, to mix the graphics of the player\'s ROMs', () => {
  it('draws a property in its owner\'s colours, neutral without one', () => {
    // Standing drawings: the neutral row, then one row per army.
    expect(buildingArt(awds, 'city', undefined, false)).toEqual([42, 2]);
    expect(buildingArt(awds, 'city', 'greenEarth', false)).toEqual([42, 5]);
    expect(buildingArt(aw1, 'base', undefined, false)).toEqual([30, 1]);
    expect(buildingArt(aw1, 'base', 'orangeStar', false)).toEqual([32, 2]);
  });

  it('keeps silos in the neutral colours and gives AW1 its snowy drawings', () => {
    expect(buildingArt(aw2, 'silo', 'blueMoon', false)).toEqual([156, 8]);
    expect(buildingArt(aw2, 'siloUsed', 'greenEarth', false)).toEqual([164, 8]);
    expect(buildingArt(aw1, 'city', 'orangeStar', true)).toEqual([120, 2]);
    expect(buildingArt(awds, 'city', 'orangeStar', true)).toEqual([42, 3]);
  });

  it('stands AW2\'s properties up, the HQ one drawing per army in its owner\'s colours, and takes the snowy ones in snow', () => {
    expect(buildingArt(aw2, 'hq', 'blueMoon', false)).toEqual([108, 10]);
    expect(buildingArt(aw2, 'hq', 'blackHole', false)).toEqual([132, 13]);
    // An HQ no army owns: Orange Star's drawing in the neutral colours.
    expect(buildingArt(aw2, 'hq', undefined, false)).toEqual([100, 8]);
    expect(buildingArt(aw2, 'city', 'blueMoon', false)).toEqual([140, 10]);
    expect(buildingArt(aw2, 'lab', undefined, false)).toEqual([148, 8]);
    expect(buildingArt(aw2, 'lab', 'orangeStar', true)).toEqual([248, 9]);
    expect(buildingArt(aw2, 'hq', 'blueMoon', true)).toEqual([208, 10]);
  });

  it('has no drawing of what its game does not have', () => {
    expect(buildingArt(aw1, 'lab', undefined, false)).toBeNull();
    expect(buildingArt(aw1, 'comTower', 'orangeStar', false)).toBeNull();
    expect(buildingArt(aw2, 'comTower', undefined, false)).toBeNull();
    expect(structureArt(aw1, { type: 'blackCannon', facing: 'up', destroyed: false, width: 3 })).toBeNull();
    expect(structureArt(aw2, { type: 'blackCrystal', facing: 'down', destroyed: false, width: 1 })).toBeNull();
    expect(structureArt(awds, { type: 'laser', facing: 'down', destroyed: false, width: 1 })).toBeNull();
  });

  it('gives each structure to the first ROM that draws it: the chosen graphics, then the others', () => {
    const laser = { type: 'laser', facing: 'down', destroyed: false, width: 1 } as const;
    const crystal = { type: 'blackCrystal', facing: 'down', destroyed: false, width: 1 } as const;
    const cannon = { type: 'minicannon', facing: 'down', destroyed: false, width: 1 } as const;
    // Dual Strike has no laser, Death Ray or factory: AW2's show on its graphics; AW2 has no crystal.
    expect(firstDrawing([awds, aw2, aw1], (k) => structureArt(k, laser))).toEqual([aw2, [0, 0, 16, 32]]);
    expect(firstDrawing([awds, aw2], (k) => structureArt(k, { type: 'factory', facing: 'down', destroyed: false, width: 3 }))?.[0]).toBe(aw2);
    expect(firstDrawing([aw2, awds], (k) => structureArt(k, crystal))?.[0]).toBe(awds);
    // What both draw stays the chosen game's.
    expect(firstDrawing([aw2, awds], (k) => structureArt(k, cannon))).toEqual([aw2, [8, 0, 16, 32]]);
    expect(firstDrawing([awds, aw2], (k) => structureArt(k, cannon))).toEqual([awds, [50, 3, 16, 32]]);
    // The wreck of a big one, each game's own; a 1x1 one leaves a plain.
    expect(structureArt(aw2, { type: 'deathray', facing: 'down', destroyed: true, width: 3 })).toEqual([136, 0, 48, 48]);
    expect(structureArt(aw2, { ...laser, destroyed: true })).toBeNull();
  });

  it('colours AW2\'s structures as Black Hole, and as the game does when Black Hole does not play', () => {
    expect(sheetRow(0, true)).toBe(0);
    expect(sheetRow(0, false)).toBe(1);
    // The volcano keeps its own row.
    expect(sheetRow(2, false)).toBe(2);
    expect(sheetShadows(aw2)).toEqual([[132, 206, 156], [107, 132, 148]]);
    expect(sheetShadows(awds)).toEqual([]);
    // A renderer that casts real shadows leaves those pixels out of the standing drawings.
    expect(romTheme(aw1, [aw2]).standingShadows).toEqual([[132, 206, 156], [107, 132, 148]]);
  });

  it('draws a structure as it faces, and the rubble of a big one', () => {
    expect(structureArt(awds, { type: 'minicannon', facing: 'down', destroyed: false, width: 1 })).toEqual([50, 3, 16, 32]);
    expect(structureArt(awds, { type: 'blackCrystal', facing: 'down', destroyed: false, width: 1 })).toEqual([70, 3, 16, 32]);
    expect(structureArt(awds, { type: 'blackCannon', facing: 'up', destroyed: true, width: 3 })).toEqual([80, 3, 48, 48]);
    expect(structureArt(awds, { type: 'minicannon', facing: 'down', destroyed: true, width: 1 })).toBeNull();
  });

  it('takes what the chosen graphics lack from the first other ROM that has it', () => {
    // AW1 graphics, with AW2 then Dual Strike to borrow from: a Dual Strike crystal used to be a labelled block.
    const crystal = { type: 'blackCrystal', facing: 'down', destroyed: false, width: 1 } as const;
    expect(firstDrawing([aw1, aw2, awds], (k) => structureArt(k, crystal))).toEqual([awds, [70, 3, 16, 32]]);
    expect(firstDrawing([aw1, aw2, awds], (k) => buildingArt(k, 'lab', undefined, false))).toEqual([aw2, [148, 8]]);
    expect(firstDrawing([aw1, awds], (k) => buildingArt(k, 'lab', undefined, false))).toEqual([awds, [44, 2]]);
    expect(firstDrawing([aw2, awds, aw1], (k) => buildingArt(k, 'comTower', 'blueMoon', false))).toEqual([awds, [40, 4]]);
    // The chosen graphics first, and the built-in drawing when no ROM has it.
    expect(firstDrawing([aw1, aw2, awds], (k) => buildingArt(k, 'city', undefined, false))?.[0]).toBe(aw1);
    expect(firstDrawing([aw1, aw2], (k) => structureArt(k, crystal))).toBeNull();
  });

  it('knows the ground a kit lends: AW2 has pipes and the ground of structures, AW1 neither', () => {
    expect(undrawnTerrains(aw1).has('pipe')).toBe(true);
    expect(undrawnTerrains(aw1).has('structure')).toBe(true);
    for (const terrain of ['pipe', 'pipeSeam', 'structure', 'lab', 'silo'] as const) expect(undrawnTerrains(aw2).has(terrain)).toBe(false);
  });

  it('tells the HD-2D board the painted shadows of borrowed standing drawings, apart from the ground\'s', () => {
    // Dual Strike's shadow colour is AW2's own: taken out of AW2's ground too, its flat mountains would lose theirs.
    const standing = kit({ game: 'awds', tall: {}, bgPalettes: [Uint16Array.from({ length: 16 }, (_, i) => (i === 3 ? 0x4f30 : 0x1b54))] });
    const mixed = romTheme(aw2, [standing]);
    expect(mixed.drawnShadows).toBeUndefined();
    expect(mixed.standingShadows).toEqual([...sheetShadows(aw2), ...lookShadows(standing)]);
    const own = romTheme(standing, [aw2]);
    expect(own.drawnShadows).toEqual(lookShadows(standing));
    expect(own.standingShadows).toEqual([...lookShadows(standing), ...sheetShadows(aw2)]);
    expect(romTheme(aw1, [kit({})]).standingShadows).toBeUndefined();
  });

  it('drops a lent block\'s plain, pixel by pixel', () => {
    const plain = Uint8ClampedArray.from([10, 200, 10, 255, 12, 190, 12, 255, 10, 200, 10, 255]);
    const pipe = Uint8ClampedArray.from([10, 200, 10, 255, 150, 90, 80, 255, 10, 201, 10, 255]);
    expect([...withoutPlain(pipe, plain)]).toEqual([10, 200, 10, 0, 150, 90, 80, 255, 10, 201, 10, 255]);
    // The kit's own pixels stay as they are.
    expect(pipe[3]).toBe(255);
  });

  /** A small Bolt: three tiles over three, its top corners left to the ground, weak points at its bottom corners. */
  const bolt: GrandBoltArt = {
    width: 3,
    tiles: new Uint8Array(0),
    palette: new Uint16Array(16),
    cells: Int16Array.from([-1, 0, -1, 4, 8, 12, 16, 20, 24]),
    weakPoints: [
      [0, 2],
      [2, 2],
    ],
    destroyed: 28,
  };
  const W = 6;
  /** A 6x5 map: `rows` of letters (s: the terrain of a structure), weak points at `points` (x, y, destroyed). */
  const boltMap = (rows: string[], points: [number, number, boolean?][]) =>
    ({
      width: W,
      height: rows.length,
      tiles: [...rows.join('')].map((c) => ({ terrain: (c === 's' ? 'structure' : 'plain') as TerrainId })),
      structures: points.map(([x, y, destroyed]) => ({ type: 'gboltWeakPoint', x, y, destroyed: !!destroyed }) as StructureState),
    }) as Pick<GameState, 'width' | 'height' | 'tiles' | 'structures'> as GameState;
  const laid = (rows: string[], points: [number, number, boolean?][]) => [...grandBoltTiles(bolt, boltMap(rows, points))].sort(([a], [b]) => a - b);

  it('lays the Grand Bolt where its weak points stand as on the game\'s map, on the tiles that are its body', () => {
    // The whole picture, its top left corner on (2, 1).
    expect(laid(['......', '...s..', '..sss.', '..sss.', '......'], [[2, 3], [4, 3]])).toEqual([
      [1 * W + 3, 0],
      [2 * W + 2, 4],
      [2 * W + 3, 8],
      [2 * W + 4, 12],
      [3 * W + 2, 16],
      [3 * W + 3, 20],
      [3 * W + 4, 24],
    ]);
    // A tile of its body turned into a plain stays a plain.
    expect(laid(['......', '...s..', '..s.s.', '..sss.', '......'], [[2, 3], [4, 3]]).some(([i]) => i === 2 * W + 3)).toBe(false);
  });

  it('draws a weak point placed alone as one, and a destroyed one as the body it becomes', () => {
    // One weak point is not the Bolt: its own drawing, nothing around.
    expect(laid(['......', '...s..', '..sss.', '..sss.', '......'], [[2, 3]])).toEqual([[3 * W + 2, 16]]);
    expect(laid(['s.....'], [[0, 0, true]])).toEqual([[0, 28]]);
    // On the Bolt, the picture stays with the destroyed one changed (the game changes that tile alone).
    const hit = laid(['......', '...s..', '..sss.', '..sss.', '......'], [[2, 3], [4, 3, true]]);
    expect(hit.length).toBe(7);
    expect(hit.find(([i]) => i === 3 * W + 4)).toEqual([3 * W + 4, 28]);
    // A picture that would hang over the map's edge is not laid: no weak point stands outside.
    expect(laid(['....ss', '....ss', '....ss'], [[4, 2], [5, 2]])).toEqual([
      [2 * W + 4, 16],
      [2 * W + 5, 16],
    ]);
    expect(laid(['......'], [])).toEqual([]);
  });

  it('takes the sand of its map off the Bolt\'s drawing: the yellows, not its greys nor its reds', () => {
    // A light grey and a dark one, a light sand and a dark one, a weak point's pink and its red.
    const colours = [[240, 224, 240], [96, 80, 104], [255, 248, 144], [240, 220, 96], [240, 168, 160], [248, 72, 136]];
    const drawing = Uint8ClampedArray.from(colours.flatMap((c) => [...c, 255]));
    expect([...withoutSand(drawing)].filter((_, i) => i % 4 === 3)).toEqual([255, 255, 0, 0, 255, 255]);
    expect(drawing[11]).toBe(255);
  });
});
